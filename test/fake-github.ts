// The fake GitHub: a small HTTP server on 127.0.0.1 (ephemeral port) answering
// the REST calls the GitHub adapter makes, over in-memory repos. Each is seeded
// with a fixture Site config and top-level Site files, so the Publisher's tests
// run standalone with no Site checkout.
//
// The FakeGitHub is itself its default repo (private): `fake.head()`,
// `fake.changeMode` and the rest act on it. `addRepo` adds another, with its
// own visibility, token, branch, Site config, history, runs and modes. The
// request log is one for all of them: `requestsTo(repo)` picks one repo's.
//
// What it enforces, like GitHub:
//   - only its own repos exist; a request whose token belongs to none of them
//     gets 401 Bad credentials; a token of another repo gets 404 from a private
//     repo, and from a public one its reads but 403 for a write;
//   - a non-forced ref update succeeds only as a fast forward (compare-and-swap
//     on the repo's branch);
//   - a deploy run exists only for a commit that `main` was moved to, and only
//     under the deploy workflow named in the Site config: a request naming any
//     other workflow gets 404;
//   - it speaks REST only: any GraphQL request is refused.
//
// Deploy modes (`deployMode`) say how the deploy run of each push progresses.
// Change modes (`changeMode`) say what happens around the Publisher's ref
// update: another machine moves main first (lost race, Named race), the update
// lands but its answer is lost, the token is refused (auth failure), or the
// update is refused for another reason (a protected branch).

import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

// Written out here, not imported from the core (SITE_CONFIG_PATH): an
// independent oracle of where a Site keeps its config.
export const SITE_CONFIG_FILE = 'site.config.json';

// Where a Site keeps its manifest: an independent oracle too (MANIFEST_PATH).
export const MANIFEST_FILE = 'artifacts.json';

// Fixture Site config for tests' expectations. Its shape is an independent
// oracle of the core's SiteConfig, not an import of it.
export interface SiteFacts {
	linkBase: string;
	artifactFolder: string;
	maxFileMiB: number;
	deployWorkflow: string;
}
export const SITE: SiteFacts = {
	linkBase: 'https://a.example',
	artifactFolder: 'site',
	maxFileMiB: 25,
	deployWorkflow: 'site.yml',
};

// Fixture top-level Site files (not Artifact folders).
const SITE_FIXTURE_FILES: Record<string, string> = {
	'index.html': '<!doctype html><title>Site</title>\n',
	'404.html': '<!doctype html><title>Not found</title>\n',
	'robots.txt': 'User-agent: *\nDisallow: /\n',
	_headers: '/*\n  X-Robots-Tag: noindex\n',
};

export function siteFiles(): string[] {
	return Object.keys(SITE_FIXTURE_FILES);
}

// --- In-memory git objects (real git object ids) ------------------------------

type Mode = '100644' | '100755' | '040000' | '160000' | '120000';
interface TreeEntry {
	name: string;
	mode: Mode;
	type: 'blob' | 'tree' | 'commit';
	sha: string;
}
export interface Commit {
	sha: string;
	tree: string;
	parents: string[];
	message: string;
	date: string; // ISO 8601
}
type FlatTree = Map<string, { mode: Mode; type: 'blob' | 'commit'; sha: string }>;

function gitHash(kind: string, body: Buffer): string {
	return createHash('sha1')
		.update(Buffer.concat([Buffer.from(`${kind} ${body.length}\0`), body]))
		.digest('hex');
}

// gitBlobId: the id git gives a file's bytes, an independent oracle of the core's.
export function gitBlobId(content: Buffer): string {
	return gitHash('blob', content);
}

// --- Deploy runs ----------------------------------------------------------------

export interface Run {
	id: number;
	head_sha: string;
	head_branch: string;
	event: 'push';
	status: 'queued' | 'in_progress' | 'completed';
	conclusion: null | 'success' | 'failure' | 'cancelled' | 'timed_out';
	views: number; // GET /actions/runs/{id} answered so far
}

export interface DeployMode {
	// Called when `main` moves to a commit: create its run, or not.
	onPush(fake: FakeRepo, sha: string): Run | undefined;
	// Called before each GET of the run: advance its state.
	onView(fake: FakeRepo, run: Run): void;
}

export const deployModes = {
	// The run starts queued, is in progress on the first look, and has succeeded
	// from the second (so a Publisher that reads it once before waiting can't pass).
	success: {
		onPush: (fake, sha) => fake.addRun(sha),
		onView(_fake, run) {
			if (run.views === 0) run.status = 'in_progress';
			else complete(run, 'success');
		},
	},
	// The run fails (as a failed build, deploy or smoke check does).
	failure: {
		onPush: (fake, sha) => fake.addRun(sha),
		onView: (_fake, run) => complete(run, 'failure'),
	},
	// The run is in progress for SLOW_VIEWS looks, then succeeds.
	slow: {
		onPush: (fake, sha) => fake.addRun(sha),
		onView(_fake, run) {
			if (run.views < SLOW_VIEWS) run.status = 'in_progress';
			else complete(run, 'success');
		},
	},
	// The run never completes.
	stuck: {
		onPush: (fake, sha) => fake.addRun(sha),
		onView: (_fake, run) => void (run.status = 'in_progress'),
	},
	// No run ever appears.
	norun: {
		onPush: () => undefined,
		onView() {},
	},
	// The first look at the run of main's head: another machine pushes to main,
	// which cancels that run; the newer push's run (containing the first
	// commit) succeeds. Runs of commits that are no longer main's head end
	// cancelled, as GitHub's concurrency group cancels them.
	superseded: {
		onPush: (fake, sha) => fake.addRun(sha),
		onView(fake, run) {
			if (run.head_sha === fake.head() && fake.supersedes === 0) {
				fake.supersedes++;
				fake.pushUnrelated();
			}
			complete(run, run.head_sha === fake.head() ? 'success' : 'cancelled');
		},
	},
	// Like superseded, but another machine pushes on every look at main's head
	// run: the Publisher has to stop following at some point.
	supersededForever: {
		onPush: (fake, sha) => fake.addRun(sha),
		onView(fake, run) {
			if (run.head_sha === fake.head()) {
				fake.supersedes++;
				fake.pushUnrelated();
			}
			complete(run, 'cancelled');
		},
	},
	// The run is cancelled and no newer push follows.
	cancelled: {
		onPush: (fake, sha) => fake.addRun(sha),
		onView: (_fake, run) => complete(run, 'cancelled'),
	},
	// The run is cancelled, and someone re-runs the deploy of main's previous
	// commit meanwhile: a newer run, but of a commit without the change.
	cancelledByOldRerun: {
		onPush: (fake, sha) => fake.addRun(sha),
		onView(fake, run) {
			if (run.head_sha === fake.head() && run.conclusion === null) {
				fake.addRun(fake.commit(run.head_sha).parents[0]!);
			}
			complete(run, 'cancelled');
		},
	},
} satisfies Record<string, DeployMode>;
export type DeployModeName = keyof typeof deployModes;

// Looks at a run the slow mode answers in_progress before it succeeds.
export const SLOW_VIEWS = 3;

function complete(run: Run, conclusion: NonNullable<Run['conclusion']>): void {
	Object.assign(run, { status: 'completed', conclusion });
}

// What happens around the Publisher's ref updates (PATCH of main).
export type ChangeMode =
	// Nothing: the update is a plain compare-and-swap.
	| { kind: 'none' }
	// Lost race: just before each of the next `times` updates, another machine
	// pushes an unrelated commit, so the update is not a fast forward.
	| { kind: 'lostRace'; times: number }
	// Named race: just before the next update, another machine publishes the
	// Named Link `name` (its index.html holds `html`).
	| { kind: 'namedRace'; name: string; html: string }
	// Conflicting change: just before the next update, another machine changes
	// the existing Artifact `name` (its index.html becomes `html`), or deletes
	// it (`html: null`).
	| { kind: 'conflictingChange'; name: string; html: string | null }
	// Lands but errors: the next update moves main, then its answer is lost:
	// the connection drops ('drop') or GitHub answers 502 ('502'). With
	// pushOnTop, another machine pushes on top of it right away. With
	// compareFails, every compare of two commits answers 502 from then on, so
	// whether the update landed can't be read back.
	| { kind: 'landsButErrors'; answer: 'drop' | '502'; pushOnTop?: boolean; compareFails?: boolean }
	// Auth failure: every request is refused as GitHub refuses a revoked token
	// ('bad-credentials': 401), or every write as it refuses a read-only token
	// ('read-only': 403).
	| { kind: 'authFailure'; as: 'bad-credentials' | 'read-only' }
	// No access: every request is answered as GitHub answers for a private repo
	// the token can't see, or one that doesn't exist (404).
	| { kind: 'noAccess' }
	// Protected: every ref update is refused as GitHub refuses one to a
	// protected branch (422, main unmoved).
	| { kind: 'protected' }
	// No Actions access: every Actions request is refused as GitHub refuses a
	// token without that permission (403).
	| { kind: 'noActions' }
	// No Contents access: the repo itself can be seen, but every request for its
	// git objects or files is refused as GitHub refuses a token without that
	// permission (403).
	| { kind: 'noContents' };

// What GitHub answers a ref update to a protected branch.
export const PROTECTED_MESSAGE = 'Protected branch update failed for refs/heads/main.';

// What GitHub answers a write with a token lacking write access.
export const READ_ONLY_MESSAGE = 'Resource not accessible by personal access token';

// Thrown by a route to drop the connection without answering.
class DropConnection extends Error {}

// --- The fake ------------------------------------------------------------------

export interface LoggedRequest {
	method: string;
	path: string;
	query: URLSearchParams;
	status: number;
	// The id of the blob a blob upload made.
	blob?: string;
}

class HttpError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

interface Answer {
	status: number;
	body?: unknown;
	raw?: Buffer;
}

export interface FakeRepoOptions {
	owner: string;
	repo: string;
	private: boolean;
	// The one token with access to this repo (two repos may share one).
	token: string;
	branch?: string; // main by default
	site?: Partial<SiteFacts>; // what its Site config says otherwise than SITE
}

// One repo: its git objects, branch, deploy runs and modes.
export class FakeRepo {
	readonly token: string;
	readonly owner: string;
	readonly repo: string;
	readonly private: boolean;
	readonly branch: string;
	readonly site: SiteFacts;
	// The repo's web page: a host the Publisher could not guess, so a URL in
	// its messages can only have come from GitHub's answers.
	readonly webUrl: string;
	readonly runs: Run[] = [];
	deployMode: DeployModeName = 'success';
	changeMode: ChangeMode = { kind: 'none' };
	// Pushes the superseded modes made so far.
	supersedes = 0;
	// Set by landsButErrors with compareFails: compares answer 502.
	private compareFails = false;

	private blobs = new Map<string, Buffer>();
	private trees = new Map<string, TreeEntry[]>();
	private commits = new Map<string, Commit>();
	private refs = new Map<string, string>();
	private nextRunId = 1000;

	constructor(opts: FakeRepoOptions) {
		this.token = opts.token;
		this.owner = opts.owner;
		this.repo = opts.repo;
		this.private = opts.private;
		this.branch = opts.branch ?? 'main';
		this.site = { ...SITE, ...opts.site };
		this.webUrl = `https://github.example/${this.owner}/${this.repo}`;
	}

	// --- Seeding and moving main (as another machine would) ---

	// The first commit on main: the fixture Site's top-level files and Site config.
	seedSite(): string {
		const files: Record<string, Buffer> = {
			[SITE_CONFIG_FILE]: Buffer.from(`${JSON.stringify(this.site, null, '\t')}\n`),
		};
		for (const [name, content] of Object.entries(SITE_FIXTURE_FILES)) {
			files[`${this.site.artifactFolder}/${name}`] = Buffer.from(content);
		}
		return this.commitFiles('seed', files);
	}

	// seedArtifact: an Artifact already published, as `publish: <slug>`.
	seedArtifact(slug: string, html = '<title>seed</title>\n', opts: { date?: string } = {}): string {
		return this.changeArtifact('publish', slug, { 'index.html': html }, opts);
	}

	// changeArtifact: another machine's Publisher makes a change: the files (none
	// for a delete), by path in the Artifact's folder, and the manifest entry, in
	// one commit. The manifest's shape is an independent oracle of the core's; a
	// title here is plain text in a bare <title>.
	changeArtifact(verb: 'publish' | 'update' | 'delete', slug: string, files: Record<string, string | Buffer>, opts: { date?: string } = {}): string {
		const folder = `${this.site.artifactFolder}/${slug}`;
		const artifacts = this.manifest()?.artifacts ?? {};
		if (verb === 'delete') delete artifacts[slug];
		else artifacts[slug] = { title: String(files['index.html']).match(/<title>([^<]*)/)?.[1]?.trim() ?? '', updated: opts.date ?? new Date().toISOString() };
		const sorted = Object.fromEntries(Object.entries(artifacts).sort(([a], [b]) => (a < b ? -1 : 1)));
		return this.commitFiles(`${verb}: ${slug}`, {
			...(verb === 'delete' ? { [folder]: null } : Object.fromEntries(Object.entries(files).map(([path, content]) => [`${folder}/${path}`, content]))),
			[MANIFEST_FILE]: `${JSON.stringify({ version: 1, artifacts: sorted }, null, '\t')}\n`,
		}, opts);
	}

	// commitFiles: one commit on main adding or replacing these files (null
	// deletes a path and everything under it), then main moves to it. `modes`
	// makes some of them something else than a regular file: a symlink (120000,
	// its content the target), a submodule (160000), an executable (100755).
	commitFiles(message: string, files: Record<string, string | Buffer | null>, opts: { date?: string; modes?: Record<string, Mode> } = {}): string {
		const head = this.refs.get(this.branch);
		const flat = head ? this.flatten(this.commits.get(head)!.tree) : new Map();
		for (const [path, content] of Object.entries(files)) {
			if (content === null) this.removePath(flat, path);
			else {
				const mode = opts.modes?.[path] ?? '100644';
				flat.set(path, { mode, type: mode === '160000' ? 'commit' : 'blob', sha: this.putBlob(Buffer.from(content)) });
			}
		}
		const sha = this.putCommit(this.buildTree(flat), head ? [head] : [], message, opts.date);
		this.moveMain(sha);
		return sha;
	}

	// pushUnrelated: another machine pushes a commit that touches no Artifact.
	pushUnrelated(): string {
		return this.commitFiles('another machine', { [`other-machine-${this.commits.size}.txt`]: 'x\n' });
	}

	// --- Inspection ---

	head(): string {
		return this.refs.get(this.branch)!;
	}

	commit(sha: string): Commit {
		const c = this.commits.get(sha);
		if (!c) throw new Error(`fake GitHub: no commit ${sha}`);
		return c;
	}

	// readFile: a file's bytes at a commit (default: main), or undefined.
	readFile(path: string, ref = this.head()): Buffer | undefined {
		const entry = this.flatten(this.commit(ref).tree).get(path);
		return entry && this.blobs.get(entry.sha);
	}

	// modeOf: a file's git mode on main, or undefined.
	modeOf(path: string): string | undefined {
		return this.flatten(this.commit(this.head()).tree).get(path)?.mode;
	}

	// manifest: artifacts.json at a commit (default: main), or undefined.
	manifest(ref = this.head()): { version: number; artifacts: Record<string, { title: string; updated: string }> } | undefined {
		const text = this.readFile(MANIFEST_FILE, ref);
		return text && JSON.parse(text.toString('utf8'));
	}

	// pathsAt: the path of every file at a commit.
	pathsAt(ref: string): string[] {
		return [...this.flatten(this.commit(ref).tree).keys()];
	}

	// artifactFolders: the folders in the Artifact folder at a commit (default:
	// main), sorted.
	artifactFolders(ref = this.head()): string[] {
		const prefix = `${this.site.artifactFolder}/`;
		const names = new Set<string>();
		for (const path of this.flatten(this.commit(ref).tree).keys()) {
			const rest = path.startsWith(prefix) ? path.slice(prefix.length) : '';
			if (rest.includes('/')) names.add(rest.slice(0, rest.indexOf('/')));
		}
		return [...names].sort();
	}

	// changedPaths: the file paths a commit adds, changes or removes against its
	// first parent, sorted.
	changedPaths(sha: string): string[] {
		const c = this.commit(sha);
		const after = this.flatten(c.tree);
		const before = c.parents[0] ? this.flatten(this.commit(c.parents[0]).tree) : new Map();
		const paths = new Set([...after.keys(), ...before.keys()]);
		return [...paths].filter((p) => after.get(p)?.sha !== before.get(p)?.sha).sort();
	}

	// --- Internals: object store ---

	addRun(sha: string): Run {
		const run: Run = {
			id: this.nextRunId++,
			head_sha: sha,
			head_branch: this.branch,
			event: 'push',
			status: 'queued',
			conclusion: null,
			views: 0,
		};
		this.runs.push(run);
		return run;
	}

	// beforeRefUpdate: what other machines do between the Publisher reading
	// main and its ref update, per the change mode.
	private beforeRefUpdate(): void {
		const mode = this.changeMode;
		if (mode.kind === 'lostRace' && mode.times > 0) {
			mode.times--;
			this.pushUnrelated();
		} else if (mode.kind === 'namedRace') {
			this.changeMode = { kind: 'none' };
			this.changeArtifact('publish', mode.name, { 'index.html': mode.html });
		} else if (mode.kind === 'conflictingChange') {
			this.changeMode = { kind: 'none' };
			if (mode.html === null) this.changeArtifact('delete', mode.name, {});
			else this.changeArtifact('update', mode.name, { 'index.html': mode.html });
		}
	}

	private moveMain(sha: string): void {
		this.refs.set(this.branch, sha);
		deployModes[this.deployMode].onPush(this, sha);
	}

	private putBlob(content: Buffer): string {
		const sha = gitBlobId(content);
		this.blobs.set(sha, content);
		return sha;
	}

	private putTree(entries: TreeEntry[]): string {
		// git orders entries by name, a tree's name compared as if it ended in '/'.
		const key = (e: TreeEntry) => (e.type === 'tree' ? `${e.name}/` : e.name);
		const sorted = [...entries].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
		const body = Buffer.concat(
			sorted.map((e) =>
				Buffer.concat([Buffer.from(`${e.mode.replace(/^0/, '')} ${e.name}\0`), Buffer.from(e.sha, 'hex')]),
			),
		);
		const sha = gitHash('tree', body);
		this.trees.set(sha, sorted);
		return sha;
	}

	private putCommit(tree: string, parents: string[], message: string, date = new Date().toISOString()): string {
		const epoch = Math.floor(Date.parse(date) / 1000);
		const who = `Test <test@example.com> ${epoch} +0000`;
		const body = [`tree ${tree}`, ...parents.map((p) => `parent ${p}`), `author ${who}`, `committer ${who}`, '', message].join('\n');
		const sha = gitHash('commit', Buffer.from(body));
		this.commits.set(sha, { sha, tree, parents, message, date: new Date(epoch * 1000).toISOString() });
		return sha;
	}

	private flatten(treeSha: string, prefix = '', out: FlatTree = new Map()): FlatTree {
		for (const e of this.trees.get(treeSha) ?? []) {
			const path = prefix + e.name;
			if (e.type === 'tree') this.flatten(e.sha, `${path}/`, out);
			else out.set(path, { mode: e.mode, type: e.type, sha: e.sha });
		}
		return out;
	}

	private removePath(flat: FlatTree, path: string): void {
		for (const p of [...flat.keys()]) if (p === path || p.startsWith(`${path}/`)) flat.delete(p);
	}

	private buildTree(flat: FlatTree): string {
		const build = (prefix: string): string => {
			const entries: TreeEntry[] = [];
			const dirs = new Set<string>();
			for (const [path, e] of flat) {
				if (!path.startsWith(prefix)) continue;
				const rest = path.slice(prefix.length);
				const slash = rest.indexOf('/');
				if (slash === -1) entries.push({ name: rest, ...e });
				else dirs.add(rest.slice(0, slash));
			}
			for (const d of dirs) entries.push({ name: d, mode: '040000', type: 'tree', sha: build(`${prefix}${d}/`) });
			return this.putTree(entries);
		};
		return build('');
	}

	private isAncestor(ancestor: string, sha: string): boolean {
		const seen = new Set<string>();
		const stack = [sha];
		while (stack.length) {
			const s = stack.pop()!;
			if (s === ancestor) return true;
			if (seen.has(s)) continue;
			seen.add(s);
			stack.push(...(this.commits.get(s)?.parents ?? []));
		}
		return false;
	}

	// --- HTTP ---

	// answer: this repo's answer to a request whose token GitHub knows.
	answer(token: string, method: string, url: URL, input: any, accept: string): Answer {
		const mode = this.changeMode;
		const write = method !== 'GET';
		if (token !== this.token) {
			if (this.private) throw new HttpError(404, 'Not Found');
			if (write) throw new HttpError(403, READ_ONLY_MESSAGE);
		}
		if (mode.kind === 'authFailure') {
			if (mode.as === 'bad-credentials') throw new HttpError(401, 'Bad credentials');
			if (write) throw new HttpError(403, READ_ONLY_MESSAGE);
		}
		if (mode.kind === 'noAccess') throw new HttpError(404, 'Not Found');
		if (mode.kind === 'noActions' && /\/actions\//.test(url.pathname)) throw new HttpError(403, READ_ONLY_MESSAGE);
		if (mode.kind === 'noContents' && /^\/repos\/[^/]+\/[^/]+\/(git|contents)\//.test(url.pathname)) throw new HttpError(403, READ_ONLY_MESSAGE);
		return this.route(method, url, input, accept);
	}

	private route(method: string, url: URL, input: any, accept: string): Answer {
		const prefix = `/repos/${this.owner}/${this.repo}/`;
		if (method === 'GET' && url.pathname === prefix.slice(0, -1)) {
			return { status: 200, body: { full_name: `${this.owner}/${this.repo}`, html_url: this.webUrl, private: this.private } };
		}
		if (!url.pathname.startsWith(prefix)) throw new HttpError(404, 'Not Found');
		const path = url.pathname.slice(prefix.length);
		const q = url.searchParams;
		let m: RegExpMatchArray | null;

		if (method === 'GET' && (m = path.match(/^git\/ref\/heads\/(.+)$/))) {
			const sha = this.refs.get(decodeURIComponent(m[1]!));
			if (!sha) throw new HttpError(404, 'Not Found');
			return { status: 200, body: { ref: `refs/heads/${m[1]}`, object: { sha, type: 'commit' } } };
		}
		if (method === 'PATCH' && (m = path.match(/^git\/refs\/heads\/(.+)$/))) {
			const branch = decodeURIComponent(m[1]!);
			if (branch !== this.branch) throw new HttpError(422, 'Reference does not exist');
			if (!this.commits.has(input.sha)) throw new HttpError(422, 'Object does not exist');
			this.beforeRefUpdate();
			if (this.changeMode.kind === 'protected') throw new HttpError(422, PROTECTED_MESSAGE);
			if (!input.force && !this.isAncestor(this.head(), input.sha)) throw new HttpError(422, 'Update is not a fast forward');
			this.moveMain(input.sha);
			const mode = this.changeMode;
			if (mode.kind === 'landsButErrors') {
				this.changeMode = { kind: 'none' };
				if (mode.pushOnTop) this.pushUnrelated();
				if (mode.compareFails) this.compareFails = true;
				if (mode.answer === 'drop') throw new DropConnection();
				throw new HttpError(502, 'Server Error');
			}
			return { status: 200, body: { ref: `refs/heads/${m[1]}`, object: { sha: input.sha, type: 'commit' } } };
		}
		if (method === 'GET' && (m = path.match(/^compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/))) {
			if (this.compareFails) throw new HttpError(502, 'Server Error');
			const [base, head] = [m[1]!, m[2]!];
			if (!this.commits.has(base) || !this.commits.has(head)) throw new HttpError(404, 'Not Found');
			const status =
				base === head ? 'identical' : this.isAncestor(base, head) ? 'ahead' : this.isAncestor(head, base) ? 'behind' : 'diverged';
			return { status: 200, body: { status } };
		}
		if (method === 'GET' && (m = path.match(/^git\/commits\/([0-9a-f]{40})$/))) {
			const c = this.commits.get(m[1]!);
			if (!c) throw new HttpError(404, 'Not Found');
			return { status: 200, body: this.commitJson(c) };
		}
		if (method === 'POST' && path === 'git/commits') {
			if (!this.trees.has(input.tree)) throw new HttpError(422, 'Tree SHA does not exist');
			for (const p of input.parents) if (!this.commits.has(p)) throw new HttpError(422, 'Parent SHA does not exist or is not a commit object');
			const sha = this.putCommit(input.tree, input.parents, input.message);
			return { status: 201, body: this.commitJson(this.commits.get(sha)!) };
		}
		if (method === 'GET' && (m = path.match(/^git\/trees\/([0-9a-f]{40})$/))) {
			const entries = this.trees.get(m[1]!);
			if (!entries) throw new HttpError(404, 'Not Found');
			if (q.has('recursive')) {
				const flat = [...this.flatten(m[1]!)].map(([path, e]) => ({ path, ...e }));
				return { status: 200, body: { sha: m[1], tree: flat, truncated: false } };
			}
			return { status: 200, body: { sha: m[1], tree: entries.map(({ name, ...e }) => ({ path: name, ...e })), truncated: false } };
		}
		if (method === 'POST' && path === 'git/trees') {
			const flat: FlatTree = input.base_tree ? this.flatten(input.base_tree) : new Map();
			if (input.base_tree && !this.trees.has(input.base_tree)) throw new HttpError(422, 'base_tree is not a valid tree');
			for (const e of input.tree) {
				if (e.sha === null) this.removePath(flat, e.path);
				else if (e.type === 'blob' && this.blobs.has(e.sha)) flat.set(e.path, { mode: e.mode, type: 'blob', sha: e.sha });
				else throw new HttpError(422, `tree.sha ${e.sha} is not a valid blob`);
			}
			const sha = this.buildTree(flat);
			return { status: 201, body: { sha, tree: this.trees.get(sha)!.map(({ name, ...e }) => ({ path: name, ...e })), truncated: false } };
		}
		if (method === 'GET' && (m = path.match(/^git\/blobs\/([0-9a-f]{40})$/))) {
			const blob = this.blobs.get(m[1]!);
			if (!blob) throw new HttpError(404, 'Not Found');
			return { status: 200, body: { sha: m[1], encoding: 'base64', content: blob.toString('base64') } };
		}
		if (method === 'POST' && path === 'git/blobs') {
			const sha = this.putBlob(Buffer.from(input.content, input.encoding === 'base64' ? 'base64' : 'utf8'));
			return { status: 201, body: { sha } };
		}
		if (method === 'GET' && (m = path.match(/^contents\/(.+)$/))) {
			const ref = q.get('ref') ?? this.head();
			const sha = this.refs.get(ref) ?? ref;
			if (!this.commits.has(sha)) throw new HttpError(404, `No commit found for the ref ${ref}`);
			const content = this.readFile(decodeURIComponent(m[1]!), sha);
			if (!content) throw new HttpError(404, 'Not Found');
			if (!accept.includes('application/vnd.github.raw')) throw new HttpError(415, 'fake GitHub: ask for application/vnd.github.raw');
			return { status: 200, raw: content };
		}
		if (method === 'GET' && (m = path.match(/^actions\/workflows\/([^/]+)\/runs$/))) {
			if (decodeURIComponent(m[1]!) !== this.site.deployWorkflow) throw new HttpError(404, 'Not Found');
			let runs = [...this.runs].reverse();
			if (q.has('head_sha')) runs = runs.filter((r) => r.head_sha === q.get('head_sha'));
			if (q.has('branch')) runs = runs.filter((r) => r.head_branch === q.get('branch'));
			const perPage = Number(q.get('per_page') ?? 30);
			return { status: 200, body: { total_count: runs.length, workflow_runs: runs.slice(0, perPage).map((r) => this.runJson(r)) } };
		}
		if (method === 'GET' && (m = path.match(/^actions\/runs\/(\d+)$/))) {
			const run = this.runs.find((r) => r.id === Number(m![1]));
			if (!run) throw new HttpError(404, 'Not Found');
			deployModes[this.deployMode].onView(this, run);
			run.views++;
			return { status: 200, body: this.runJson(run) };
		}
		throw new HttpError(404, `fake GitHub: no route for ${method} ${url.pathname}`);
	}

	private commitJson(c: Commit) {
		return {
			sha: c.sha,
			tree: { sha: c.tree },
			parents: c.parents.map((sha) => ({ sha })),
			message: c.message,
			author: { date: c.date },
			committer: { date: c.date },
		};
	}

	private runJson(r: Run) {
		const { views: _views, ...run } = r;
		return { ...run, path: `.github/workflows/${this.site.deployWorkflow}`, html_url: `${this.webUrl}/actions/runs/${r.id}` };
	}
}

// The server, and its default repo.
export class FakeGitHub extends FakeRepo {
	url = '';
	readonly requests: LoggedRequest[] = [];
	// How long each blob upload is held before its answer, so uploads sent
	// together are seen together; and the most ever held at once.
	uploadDelayMs = 0;
	peakUploads = 0;
	private uploads = 0;
	private readonly repos: FakeRepo[] = [this];
	private server = createServer((req, res) => void this.handle(req, res));

	constructor() {
		super({ owner: 'your-name', repo: 'your-site', private: true, token: 'fake-token-for-tests' });
	}

	async start(): Promise<this> {
		await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
		this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
		return this;
	}

	async close(): Promise<void> {
		this.server.closeAllConnections();
		await new Promise<void>((resolve) => this.server.close(() => resolve()));
	}

	// addRepo: another repo on this GitHub, seeded with its own Site.
	addRepo(opts: FakeRepoOptions): FakeRepo {
		const repo = new FakeRepo(opts);
		repo.seedSite();
		this.repos.push(repo);
		return repo;
	}

	// requestsTo: the requests one repo was asked, in order.
	requestsTo(repo: FakeRepo): LoggedRequest[] {
		const path = `/repos/${repo.owner}/${repo.repo}`;
		return this.requests.filter((q) => q.path === path || q.path.startsWith(`${path}/`));
	}

	// asked: the repo a request is about.
	private asked(url: URL): FakeRepo | undefined {
		const [owner, name] = url.pathname.split('/').slice(2, 4);
		return this.repos.find((r) => r.owner === owner && r.repo === name);
	}

	private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const url = new URL(req.url ?? '/', this.url);
		const upload = req.method === 'POST' && url.pathname.endsWith('/git/blobs');
		if (upload) this.peakUploads = Math.max(this.peakUploads, ++this.uploads);
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk as Buffer);
		const raw = Buffer.concat(chunks).toString('utf8');
		if (upload) {
			if (this.uploadDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.uploadDelayMs));
			this.uploads--;
		}
		let status = 200;
		let body: unknown;
		let rawBody: Buffer | undefined;
		try {
			const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
			if (!this.repos.some((r) => r.token === token)) throw new HttpError(401, 'Bad credentials');
			const input = raw ? JSON.parse(raw) : undefined;
			if (url.pathname === '/graphql') throw new HttpError(400, 'fake GitHub: GraphQL is refused, the Publisher speaks REST only');
			const repo = this.asked(url);
			if (!repo) throw new HttpError(404, 'Not Found');
			const answer = repo.answer(token, req.method ?? 'GET', url, input, req.headers.accept ?? '');
			status = answer.status;
			body = answer.body;
			rawBody = answer.raw;
		} catch (e) {
			if (e instanceof DropConnection) {
				this.requests.push({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, status: 0 });
				req.socket.destroy();
				return;
			}
			status = e instanceof HttpError ? e.status : 500;
			body = { message: e instanceof Error ? e.message : String(e) };
		}
		this.requests.push({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, status, ...(upload && status === 201 ? { blob: (body as { sha: string }).sha } : {}) });
		if (rawBody) {
			res.writeHead(status, { 'content-type': 'application/vnd.github.raw' }).end(rawBody);
		} else {
			res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
		}
	}
}
