// The atomic change protocol: every change to the Site is one commit made
// through the API. Read the branch head and what the change needs at it, build
// one commit `<verb>: <slug>` on it (the Artifact's files and its manifest
// entry together), then move the branch without forcing. A
// failure before the branch moves leaves nothing behind: the commit is never
// reachable.
//
// When the move is refused because the branch moved meanwhile (another
// machine), the change is planned again on the new head (every check re-runs:
// a name taken meanwhile now fails) and retried, at most MOVE_RETRIES times.
// When the move fails any other way, the branch is read back: if it holds the
// commit, the change landed (an unclear answer: reported as not confirmed
// live, never retried); otherwise the failure is shown as GitHub gave it.

import { DeployUnconfirmed, Failure, GitHubFailure } from './failures.ts';
import { MANIFEST_PATH, removeEntry, serialiseManifest, setEntry } from './manifest.ts';
import type { FolderEntry, Head, InputFile, RemoteFile, Repo } from './repo.ts';
import { linkFor, type SiteConfig } from './site.ts';

// A change whose branch moved under it is rebuilt and retried this many times,
// then given up.
export const MOVE_RETRIES = 3;

// The state of the Site a change is planned against.
export interface Snapshot {
	head: Head;
	site: SiteConfig;
	// The Artifact folder's entries: Artifacts and the Site's own files (names.ts
	// says which is which).
	entries: readonly FolderEntry[];
}

export type Verb = 'publish' | 'update' | 'delete';
// Each verb as done, for messages ("nothing was published").
export const DONE: Record<Verb, string> = { publish: 'published', update: 'updated', delete: 'deleted' };

// commitMessage: the message of a change's commit.
export function commitMessage(verb: Verb, slug: string): string {
	return `${verb}: ${slug}`;
}

export interface Change {
	verb: Verb;
	slug: string;
	// The Artifact folder's new files; none removes the folder.
	files: readonly InputFile[];
	// What the Artifact folder holds now, when the plan had to look.
	remote?: readonly RemoteFile[];
	// The Artifact already is exactly this: nothing to commit, nothing to deploy.
	unchanged?: boolean;
}

export async function snapshot(repo: Repo): Promise<Snapshot> {
	const head = await repo.head();
	const site = await repo.readSiteConfig(head.commit);
	const entries = await repo.listFolder(head.tree, site.artifactFolder);
	return { head, site, entries };
}

// landChange: plans the change against the branch's current state and lands
// it as one commit. Returns the change, the Site it was planned against, and
// the commit now on the branch (none when the plan says nothing changed).
export async function landChange(
	repo: Repo,
	plan: (s: Snapshot) => Change | Promise<Change>,
): Promise<{ change: Change; site: SiteConfig; commit: string | undefined }> {
	for (let retry = 0; ; retry++) {
		const s = await snapshot(repo);
		const change = await plan(s);
		if (change.unchanged) return { change, site: s.site, commit: undefined };
		const folder = `${s.site.artifactFolder}/${change.slug}`;
		// Read at the head being built on, so a retry keeps the entries other
		// machines wrote meanwhile.
		const before = await repo.readManifest(s.head.commit);
		const manifest = change.verb === 'delete' ? removeEntry(before, change.slug) : setEntry(before, change.slug, change.files);
		const rootFiles = [{ path: MANIFEST_PATH, content: Buffer.from(serialiseManifest(manifest)) }];
		const commit = await repo.createCommit(s.head, { folder, files: change.files, rootFiles, remote: change.remote }, commitMessage(change.verb, change.slug));
		try {
			await repo.moveBranch(commit);
			return { change, site: s.site, commit };
		} catch (e) {
			if (!(e instanceof GitHubFailure)) throw e;
			const { now, landed } = await readBack(repo, change, commit, e);
			if (landed) {
				throw new DeployUnconfirmed({
					verb: change.verb,
					link: linkFor(s.site, change.slug),
					reason: `'${commitMessage(change.verb, change.slug)}' reached ${repo.branch} although GitHub answered an error (${e.message})`,
					workflow: s.site.deployWorkflow,
					branch: repo.branch,
				});
			}
			// Refused as not a fast forward (422) while the branch moved: a lost race.
			if (e.status !== 422 || now === s.head.commit) throw e;
			if (retry === MOVE_RETRIES) {
				throw new Failure(
					'conflict',
					`${repo.branch} kept moving: gave up after ${MOVE_RETRIES} retries; nothing was ${DONE[change.verb]}, try again`,
				);
			}
		}
	}
}

// readBack: the branch's head after a failed move, and whether it holds the
// change's commit. If either can't be read, whether the change landed is
// unknown: say so, so nobody runs it again blindly.
async function readBack(repo: Repo, change: Change, commit: string, cause: GitHubFailure): Promise<{ now: string; landed: boolean }> {
	try {
		const now = (await repo.head()).commit;
		return { now, landed: await repo.contains(commit, now) };
	} catch (e) {
		throw new Failure(
			'github',
			`${cause.message}\ncould not read ${repo.branch} back to see whether '${commitMessage(change.verb, change.slug)}' landed (${(e as Error).message}): ` +
				`check ${repo.branch} before running ${change.verb} again`,
		);
	}
}
