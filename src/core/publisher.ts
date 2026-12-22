// The Publisher core: the operations, on plain inputs (names, files), over a
// Repo. It knows nothing about the command line, so a future MCP server calls
// it unchanged. Failures are thrown as typed Failures (failures.ts).

import { isUnchanged } from './blob.ts';
import { type Change, DONE, landChange, snapshot, type Snapshot, type Verb } from './change.ts';
import { publishChecks } from './checks.ts';
import { type PollBudget, waitForDeploy } from './deploy.ts';
import { Failure } from './failures.ts';
import { checkNames, checkSizes } from './input.ts';
import { checkExisting, checkName, isTaken, newSlug, siteFiles, type SlugSource } from './names.ts';
import { type GetFault, place, prepareTarget } from './output.ts';
import { withLink } from './placeholder.ts';
import type { InputFile, RemoteFile, Repo } from './repo.ts';
import { linkFor, type SiteConfig } from './site.ts';

export interface Context {
	repo: Repo;
	poll: PollBudget;
	slugs: SlugSource;
	// Tells the author something worth knowing that is not a failure (a warning).
	warn(message: string): void;
	// get's forced filesystem failure (test hook).
	getFault?: GetFault;
}

export interface Published {
	slug: string;
	link: string;
}

// publish: a new Artifact, at the Named Link `name` if given, else at a random
// Link. Resolves once its deploy run succeeded (the Link is live).
export async function publish(ctx: Context, files: readonly InputFile[], name?: string): Promise<Published> {
	checkNames(files);
	const { change, site, commit } = await landChange(ctx.repo, (s) => {
		if (name !== undefined) {
			checkName(name, siteFiles(s.entries));
			if (isTaken(s.entries, name)) throw new Failure('refused', `'${name}' is already taken: use update to change an existing Artifact`);
		}
		const slug = name ?? newSlug(ctx.slugs, (slug) => isTaken(s.entries, slug));
		const linked = withLink(files, linkFor(s.site, slug));
		checkSizes(linked, s.site);
		return { verb: 'publish', slug, files: linked };
	});
	return { slug: change.slug, link: await conclude(ctx, site, change, commit) };
}

export interface Updated extends Published {
	// False when the Artifact already was exactly this: nothing committed or deployed.
	changed: boolean;
}

// update: replaces an existing Artifact's whole folder with these files. The
// same checks as publish run on the input. When the Artifact already is
// exactly this, nothing is committed and no deploy is waited for.
export async function update(ctx: Context, slug: string, files: readonly InputFile[]): Promise<Updated> {
	checkNames(files);
	const unseen = watching(slug);
	const { change, site, commit } = await landChange(ctx.repo, async (s) => {
		checkExisting(slug, s.entries);
		const linked = withLink(files, linkFor(s.site, slug));
		checkSizes(linked, s.site);
		unseen(s, 'update');
		const remote = await ctx.repo.listFiles(s.head.tree, `${s.site.artifactFolder}/${slug}`);
		return { verb: 'update', slug, files: linked, remote, unchanged: sameFiles(linked, remote) };
	});
	return { slug, link: await conclude(ctx, site, change, commit), changed: commit !== undefined };
}

// remove: takes an existing Artifact down in one commit. Resolves once the
// deploy that removes it succeeded; returns the Link it had.
export async function remove(ctx: Context, slug: string): Promise<Published> {
	const unseen = watching(slug);
	const { change, site, commit } = await landChange(ctx.repo, (s): Change => {
		checkExisting(slug, s.entries);
		unseen(s, 'delete');
		return { verb: 'delete', slug, files: [] };
	});
	return { slug: change.slug, link: await conclude(ctx, site, change, commit) };
}

// conclude: what every change does once it landed: name its Link, warn about
// its index.html (publish checks; a delete has none), then wait until its
// deploy confirms it live. With no commit (nothing changed) there is nothing
// to deploy: it says so. Returns the Link.
async function conclude(ctx: Context, site: SiteConfig, change: Change, commit: string | undefined): Promise<string> {
	const link = linkFor(site, change.slug);
	for (const w of publishChecks(change.files, link)) ctx.warn(w);
	if (commit === undefined) ctx.warn(`nothing changed in '${change.slug}': no commit, nothing to deploy`);
	else await waitForDeploy(ctx.repo, site, { verb: change.verb, link, commit }, ctx.poll);
	return link;
}

// watching: a check for update and delete, which plan against the Artifact as
// they first saw it. When a retry finds the Artifact changed since (another
// machine updated it in between), the change would silently replace or remove
// work this one never saw: it fails instead, committing nothing.
function watching(slug: string): (s: Snapshot, verb: Verb) => void {
	let first: string | undefined;
	return (s, verb) => {
		const id = s.entries.find((e) => e.name === slug)?.id;
		if (first !== undefined && id !== first) {
			throw new Failure(
				'conflict',
				`'${slug}' was changed from another machine while this ${verb} was being made; nothing was ${DONE[verb]}: ` +
					`run get to see its current content, then try again`,
			);
		}
		first = id;
	};
}

// sameFiles: the Artifact holds exactly these files, with the same bytes.
function sameFiles(files: readonly InputFile[], remote: readonly RemoteFile[]): boolean {
	if (files.length !== remote.length) return false;
	const byPath = new Map(remote.map((r) => [r.path, r]));
	return files.every((f) => isUnchanged(f, byPath.get(f.path)));
}

// get: copies an Artifact's files, as they are on the target branch now, into
// `dir` (new or empty; relative to the current directory). Commits nothing and
// waits for no deploy. Returns the folder's absolute, normalised path.
export async function get(ctx: Context, slug: string, dir: string): Promise<string> {
	const target = await prepareTarget(dir);
	const s = await snapshot(ctx.repo);
	checkExisting(slug, s.entries);
	const files = await ctx.repo.readFolder(s.head.tree, `${s.site.artifactFolder}/${slug}`);
	await place(target, files, ctx.getFault);
	return target;
}
