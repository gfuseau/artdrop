// The GitHub adapter: the only module that talks to GitHub, over its REST API
// (fetch, no SDK). It implements the core's Repo port for one repo and branch.
// Its base URL is configurable: the tests point it at the fake GitHub.

import { parseCommitMessage } from './core/change.ts';
import { Failure, GitHubFailure } from './core/failures.ts';
import { INDEX } from './core/input.ts';
import type { DeployRun, FolderEntry, Head, InputFile, Listing, Repo } from './core/repo.ts';
import { parseSiteConfig, SITE_CONFIG_PATH, type SiteConfig } from './core/site.ts';

export const GITHUB_API_URL = 'https://api.github.com';

// Following a cancelled deploy run looks at this many of the branch's newest runs.
const RUNS_LISTED = 20;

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
	mode?: string;
	sha: string;
}
interface RunJson {
	id: number;
	head_sha: string;
	status: string;
	conclusion: string | null;
	html_url: string;
}

// The one query of `list`: the Site config's text, the branch's last 100
// commits (their messages say which Artifact each changed, and when), and its
// tree down to <folder>/<folder>/<file> with each file's text.
const LIST_QUERY = `query ListArtifacts($owner: String!, $name: String!, $ref: String!, $config: String!) {
  repository(owner: $owner, name: $name) {
    config: object(expression: $config) { ... on Blob { text } }
    ref(qualifiedName: $ref) {
      target {
        ... on Commit {
          history(first: 100) { nodes { message committedDate } }
          tree { entries { name type object { ... on Tree { entries { name type object { ... on Tree { entries { name type object { ... on Blob { text } } } } } } } } } }
        }
      }
    }
  }
}`;

interface ListEntry {
	name: string;
	type: string;
	object?: { text?: string | null; entries?: ListEntry[] } | null;
}
interface ListData {
	repository: null | {
		config: null | { text?: string };
		ref: null | { target: { history: { nodes: { message: string; committedDate: string }[] }; tree: { entries: ListEntry[] } } };
	};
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
		const ref = await this.json<{ object: { sha: string } }>('GET', `git/ref/${this.ref}`);
		const commit = await this.json<{ tree: { sha: string } }>('GET', `git/commits/${ref.object.sha}`);
		return { commit: ref.object.sha, tree: commit.tree.sha };
	}

	async readSiteConfig(commit: string): Promise<SiteConfig> {
		const res = await this.request('GET', `contents/${SITE_CONFIG_PATH}?ref=${commit}`, undefined, 'application/vnd.github.raw+json', [404]);
		if (res.status === 404) throw new Failure('site-config', `no ${SITE_CONFIG_PATH} at the root of ${this.where()}`);
		return parseSiteConfig(await res.text());
	}

	async listFolder(tree: string, folder: string): Promise<FolderEntry[]> {
		const sha = await this.folderSha(tree, folder);
		if (sha === undefined) return [];
		// A submodule (commit) or symlink counts as a file: it is not an Artifact folder.
		return (await this.tree(sha)).map((e) => ({ name: e.path, kind: e.type === 'tree' ? 'folder' : 'file', id: e.sha }));
	}

	// folderEntries: every file entry under a folder of a tree, recursively
	// (none if the folder is absent).
	private async folderEntries(tree: string, folder: string): Promise<TreeEntry[]> {
		const sha = await this.folderSha(tree, folder);
		if (sha === undefined) return [];
		return (await this.tree(sha, true)).filter((e) => e.type !== 'tree');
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
		const blobs = await this.folderEntries(tree, folder);
		const odd = blobs.find((e) => e.type !== 'blob' || e.mode === '120000');
		if (odd) throw new Failure('refused', `${folder}/${odd.path} is not a regular file (a symlink or submodule): it can't be copied`);
		const files: InputFile[] = [];
		for (let i = 0; i < blobs.length; i += 8) {
			const batch = blobs.slice(i, i + 8);
			const got = await Promise.all(batch.map((e) => this.json<{ content: string }>('GET', `git/blobs/${e.sha}`)));
			batch.forEach((e, j) => files.push({ path: e.path, content: Buffer.from(got[j]!.content, 'base64') }));
		}
		return files;
	}

	// listing: `list`'s one request. The Artifact folder is a Site fact read in
	// the same request, so the query takes the branch's tree down to the files
	// of the folders two levels below the root (<artifactFolder>/<slug>/<file>),
	// and the folder is picked from it once the Site config is read.
	async listing(): Promise<Listing> {
		const { branch, owner, repo } = this.opts;
		const data = await this.graphql<ListData>(LIST_QUERY, { owner, name: repo, ref: `refs/heads/${branch}`, config: `${branch}:${SITE_CONFIG_PATH}` });
		const repository = data.repository;
		if (!repository?.ref) throw new Failure('github', `no branch ${branch} in ${owner}/${repo}`);
		if (!repository.config?.text) throw new Failure('site-config', `no ${SITE_CONFIG_PATH} at the root of ${this.where()}`);
		const site = parseSiteConfig(repository.config.text);
		if (site.artifactFolder.includes('/')) throw new Failure('site-config', `${SITE_CONFIG_PATH}: "artifactFolder" must be one folder at the root to be listed`);
		const { tree, history } = repository.ref.target;
		const folder = tree.entries.find((e) => e.name === site.artifactFolder && e.type === 'tree');
		const children = folder?.object?.entries ?? [];
		const entries: FolderEntry[] = children.map((e) => ({ name: e.name, kind: e.type === 'tree' ? 'folder' : 'file' }));
		const indexHtml = new Map<string, string>();
		for (const e of children) {
			const text = e.object?.entries?.find((f) => f.name === INDEX && f.type === 'blob')?.object?.text;
			if (e.type === 'tree' && text != null) indexHtml.set(e.name, text);
		}
		const updated = new Map<string, string>();
		for (const { message, committedDate } of history.nodes) {
			// A delete is not a change to a listed Artifact: only publish and update count.
			const c = parseCommitMessage(message);
			if (c && c.verb !== 'delete' && !updated.has(c.slug)) updated.set(c.slug, committedDate);
		}
		return { site, entries, indexHtml, updated };
	}

	async createCommit(base: Head, folder: string, files: readonly InputFile[], message: string): Promise<string> {
		const blobs = await Promise.all(
			files.map((f) =>
				this.json<{ sha: string }>('POST', 'git/blobs', { content: Buffer.from(f.content).toString('base64'), encoding: 'base64' }),
			),
		);
		// Files the folder has now and the new version lacks are deleted one by
		// one (sha null): deleting each file is what GitHub documents.
		const kept = new Set(files.map((f) => f.path));
		const gone = (await this.folderEntries(base.tree, folder)).filter((e) => !kept.has(e.path));
		const tree = await this.json<{ sha: string }>('POST', 'git/trees', {
			base_tree: base.tree,
			tree: [
				...files.map((f, i) => ({ path: `${folder}/${f.path}`, mode: '100644', type: 'blob', sha: blobs[i]!.sha })),
				...gone.map((e) => ({ path: `${folder}/${e.path}`, mode: e.mode ?? '100644', type: 'blob', sha: null })),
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

	// probeWrite: proves Contents write with a harmless write: an unreferenced
	// blob (no ref moves, nothing is published; GitHub garbage-collects it).
	async probeWrite(): Promise<void> {
		await this.json('POST', 'git/blobs', { content: 'artdrop token check', encoding: 'utf-8' });
	}

	async webUrl(): Promise<string> {
		return (await this.json<{ html_url: string }>('GET', '')).html_url;
	}

	// --- HTTP ---

	private where(): string {
		return `${this.opts.owner}/${this.opts.repo}@${this.opts.branch}`;
	}

	// tree: a tree's entries (with `recursive`, every entry under it, by path).
	// GitHub truncates very large trees: that is a failure, never a partial answer.
	private async tree(sha: string, recursive = false): Promise<TreeEntry[]> {
		const t = await this.json<{ tree: TreeEntry[]; truncated: boolean }>('GET', `git/trees/${sha}${recursive ? '?recursive=1' : ''}`);
		if (t.truncated) throw new Failure('github', `GitHub truncated the listing of tree ${sha}`);
		return t.tree;
	}

	private async graphql<T>(query: string, variables: Record<string, string>): Promise<T> {
		const res = await this.request('POST', 'graphql', { query, variables }, undefined, [], `${this.opts.apiUrl}/graphql`);
		const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
		if (body.errors?.length || !body.data) throw new GitHubFailure(res.status, `GitHub answered the GraphQL request with an error: ${body.errors?.map((e) => e.message).join('; ') ?? 'no data'}`);
		return body.data;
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
		url = `${this.opts.apiUrl}/repos/${this.opts.owner}/${this.opts.repo}${path && `/${path}`}`,
	): Promise<Response> {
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

function toRun(r: RunJson): DeployRun {
	return { id: r.id, headSha: r.head_sha, status: r.status, conclusion: r.conclusion, url: r.html_url };
}
