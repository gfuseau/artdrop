// The GitHub adapter: the only module that talks to GitHub, over its REST API
// (fetch, no SDK). It implements the core's Repo port for one repo and branch.
// Its base URL is configurable: the tests point it at the fake GitHub.

import { isRegularFile, isUnchanged } from './core/blob.ts';
import { Failure, GitHubFailure } from './core/failures.ts';
import { type Manifest, MANIFEST_PATH, parseManifest } from './core/manifest.ts';
import type { DeployRun, FolderEntry, Head, InputFile, RemoteFile, Repo } from './core/repo.ts';
import { parseSiteConfig, SITE_CONFIG_PATH, type SiteConfig } from './core/site.ts';

export const GITHUB_API_URL = 'https://api.github.com';

// Following a cancelled deploy run looks at this many of the branch's newest runs.
const RUNS_LISTED = 20;

// Blobs are downloaded and uploaded this many at a time: GitHub limits how many
// requests one user may have open.
const BLOB_BATCH = 8;

export interface GitHubOptions {
	apiUrl: string;
	token: string;
	owner: string;
	repo: string;
	branch: string;
}

interface TreeEntry {
	path: string;
	type: string;
	mode: string;
	sha: string;
}
interface RunJson {
	id: number;
	head_sha: string;
	status: string;
	conclusion: string | null;
	html_url: string;
}

export class GitHub implements Repo {
	private readonly opts: GitHubOptions;
	readonly branch: string;
	// The branch in a URL path: its slashes stay, the rest is encoded.
	private readonly ref: string;
	constructor(opts: GitHubOptions) {
		this.opts = opts;
		this.branch = opts.branch;
		this.ref = `heads/${opts.branch.split('/').map(encodeURIComponent).join('/')}`;
	}

	async head(): Promise<Head> {
		const sha = await this.branchCommit();
		const commit = await this.json<{ tree: { sha: string } }>('GET', `git/commits/${sha}`);
		return { commit: sha, tree: commit.tree.sha };
	}

	// branchCommit: the target branch's head commit.
	private async branchCommit(): Promise<string> {
		return (await this.json<{ object: { sha: string } }>('GET', `git/ref/${this.ref}`)).object.sha;
	}

	async readSiteConfig(commit: string): Promise<SiteConfig> {
		const text = await this.rootFile(SITE_CONFIG_PATH, commit);
		if (text === undefined) throw new Failure('site-config', `no ${SITE_CONFIG_PATH} at the root of ${this.where()}`);
		return parseSiteConfig(text);
	}

	async readManifest(commit?: string): Promise<Manifest> {
		const text = await this.rootFile(MANIFEST_PATH, commit ?? this.opts.branch);
		if (text !== undefined) return parseManifest(text);
		// GitHub also answers 404 for a missing repo or branch, and to a token
		// without access: only a branch that can be read makes this an empty Site.
		if (commit === undefined) await this.branchCommit();
		return new Map();
	}

	async listFolder(tree: string, folder: string): Promise<FolderEntry[]> {
		const sha = await this.folderSha(tree, folder);
		if (sha === undefined) return [];
		// A submodule (commit) or symlink counts as a file: it is not an Artifact folder.
		return (await this.tree(sha)).map((e) => ({ name: e.path, kind: e.type === 'tree' ? 'folder' : 'file', id: e.sha }));
	}

	async listFiles(tree: string, folder: string): Promise<RemoteFile[]> {
		const sha = await this.folderSha(tree, folder);
		if (sha === undefined) return [];
		return (await this.tree(sha, true)).filter((e) => e.type !== 'tree').map((e) => ({ path: e.path, id: e.sha, mode: e.mode }));
	}

	// folderSha: the tree of `folder` (slash-separated) inside a tree, walked
	// down one level at a time; undefined if any part is absent.
	private async folderSha(tree: string, folder: string): Promise<string | undefined> {
		let sha = tree;
		for (const part of folder.split('/').filter(Boolean)) {
			const entry = (await this.tree(sha)).find((e) => e.path === part && e.type === 'tree');
			if (!entry) return undefined;
			sha = entry.sha;
		}
		return sha;
	}

	async readFolder(tree: string, folder: string): Promise<InputFile[]> {
		const remote = await this.listFiles(tree, folder);
		const odd = remote.find((r) => !isRegularFile(r));
		if (odd) throw new Failure('refused', `${folder}/${odd.path} is not a regular file (a symlink or submodule): it can't be copied`);
		return inBatches(remote, async (r) => {
			const blob = await this.json<{ content: string }>('GET', `git/blobs/${r.id}`);
			return { path: r.path, content: Buffer.from(blob.content, 'base64') };
		});
	}

	async createCommit(
		base: Head,
		change: { folder: string; files: readonly InputFile[]; rootFiles?: readonly InputFile[]; remote?: readonly RemoteFile[] },
		message: string,
	): Promise<string> {
		const { folder, files, rootFiles = [] } = change;
		const remote = change.remote ?? (await this.listFiles(base.tree, folder));
		const byPath = new Map(remote.map((r) => [r.path, r]));
		// base_tree carries every path not named here: an unchanged file stays as
		// it is, its blob reused.
		const changed = files.filter((f) => !isUnchanged(f, byPath.get(f.path)));
		const uploads = [...changed.map((f) => ({ path: `${folder}/${f.path}`, content: f.content })), ...rootFiles];
		const blobs = await inBatches(uploads, (f) =>
			this.json<{ sha: string }>('POST', 'git/blobs', { content: Buffer.from(f.content).toString('base64'), encoding: 'base64' }),
		);
		// Files the folder has now and the new version lacks are deleted one by
		// one (sha null): deleting each file is what GitHub documents.
		const kept = new Set(files.map((f) => f.path));
		const gone = remote.filter((r) => !kept.has(r.path));
		const tree = await this.json<{ sha: string }>('POST', 'git/trees', {
			base_tree: base.tree,
			tree: [
				...uploads.map((f, i) => ({ path: f.path, mode: '100644', type: 'blob', sha: blobs[i]!.sha })),
				...gone.map((r) => ({ path: `${folder}/${r.path}`, mode: r.mode, type: 'blob', sha: null })),
			],
		});
		const commit = await this.json<{ sha: string }>('POST', 'git/commits', { message, tree: tree.sha, parents: [base.commit] });
		return commit.sha;
	}

	async moveBranch(commit: string): Promise<void> {
		await this.json('PATCH', `git/refs/${this.ref}`, { sha: commit, force: false });
	}

	async contains(ancestor: string, commit: string): Promise<boolean> {
		const c = await this.json<{ status: string }>('GET', `compare/${ancestor}...${commit}?per_page=1`);
		return c.status === 'identical' || c.status === 'ahead';
	}

	async findDeployRun(workflow: string, commit: string): Promise<DeployRun | undefined> {
		const q = new URLSearchParams({ head_sha: commit, branch: this.opts.branch, event: 'push', per_page: '1' });
		const page = await this.json<{ workflow_runs: RunJson[] }>('GET', `actions/workflows/${encodeURIComponent(workflow)}/runs?${q}`);
		const run = page.workflow_runs[0];
		return run && toRun(run);
	}

	async listDeployRuns(workflow: string): Promise<DeployRun[]> {
		const q = new URLSearchParams({ branch: this.opts.branch, event: 'push', per_page: String(RUNS_LISTED) });
		const page = await this.json<{ workflow_runs: RunJson[] }>('GET', `actions/workflows/${encodeURIComponent(workflow)}/runs?${q}`);
		return page.workflow_runs.map(toRun);
	}

	async getRun(id: number): Promise<DeployRun> {
		return toRun(await this.json<RunJson>('GET', `actions/runs/${id}`));
	}

	// probeWrite: writes a blob no commit holds (GitHub garbage-collects it).
	async probeWrite(): Promise<void> {
		await this.json('POST', 'git/blobs', { content: 'artdrop status check', encoding: 'utf-8' });
	}

	async repository(): Promise<{ webUrl: string; private: boolean }> {
		const repo = await this.json<{ html_url: string; private: boolean }>('GET', '');
		return { webUrl: repo.html_url, private: repo.private };
	}

	// --- HTTP ---

	private where(): string {
		return `${this.opts.owner}/${this.opts.repo}@${this.opts.branch}`;
	}

	// rootFile: the text of a file at the root of the repo at a ref (a commit or
	// a branch); undefined if GitHub finds none (404).
	private async rootFile(path: string, ref: string): Promise<string | undefined> {
		const res = await this.request('GET', `contents/${path}?${new URLSearchParams({ ref })}`, undefined, 'application/vnd.github.raw+json', [404]);
		return res.status === 404 ? undefined : res.text();
	}

	// tree: a tree's entries (with `recursive`, every entry under it, by path).
	// GitHub truncates very large trees: that is a failure, never a partial answer.
	private async tree(sha: string, recursive = false): Promise<TreeEntry[]> {
		const t = await this.json<{ tree: TreeEntry[]; truncated: boolean }>('GET', `git/trees/${sha}${recursive ? '?recursive=1' : ''}`);
		if (t.truncated) throw new Failure('github', `GitHub truncated the listing of tree ${sha}`);
		return t.tree;
	}

	private async json<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
		const res = await this.request(method, path, body);
		return (await res.json()) as T;
	}

	// request: one call to the repo's API. Answers outside 2xx (and `allow`)
	// become a GitHubFailure carrying GitHub's own message.
	private async request(
		method: string,
		path: string,
		body?: unknown,
		accept = 'application/vnd.github+json',
		allow: number[] = [],
	): Promise<Response> {
		const url = `${this.opts.apiUrl}/repos/${this.opts.owner}/${this.opts.repo}${path && `/${path}`}`;
		let res: Response;
		try {
			res = await fetch(url, {
				method,
				headers: {
					accept,
					authorization: `Bearer ${this.opts.token}`,
					'x-github-api-version': '2022-11-28',
					'user-agent': 'artdrop',
					...(body === undefined ? {} : { 'content-type': 'application/json' }),
				},
				body: body === undefined ? undefined : JSON.stringify(body),
			});
		} catch (e) {
			throw new GitHubFailure(0, `could not reach GitHub (${method} ${path}): ${(e as Error).cause ?? (e as Error).message}`);
		}
		if (!res.ok && !allow.includes(res.status)) {
			const text = await res.text();
			let message = text;
			try {
				message = (JSON.parse(text) as { message?: string }).message ?? text;
			} catch {}
			throw new GitHubFailure(res.status, `GitHub answered ${res.status} to ${method} ${path}: ${message}`);
		}
		return res;
	}
}

// inBatches: every item's answer, in order, asking BLOB_BATCH at a time. The
// first failure stops it: no later batch starts.
async function inBatches<T, R>(items: readonly T[], ask: (item: T) => Promise<R>): Promise<R[]> {
	const answers: R[] = [];
	for (let i = 0; i < items.length; i += BLOB_BATCH) {
		answers.push(...(await Promise.all(items.slice(i, i + BLOB_BATCH).map(ask))));
	}
	return answers;
}

function toRun(r: RunJson): DeployRun {
	return { id: r.id, headSha: r.head_sha, status: r.status, conclusion: r.conclusion, url: r.html_url };
}
