// Shared test helpers. Every test drives the real CLI as a separate process
// (`node src/cli.ts ...`) against a fresh fake GitHub, from a directory that is
// not the Publisher's, and checks only what a user sees: exit code, stdout,
// stderr, and the commits that reached the fake GitHub.

import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { configFolder, ENV, saveSites, type SiteTarget } from '../src/config.ts';
import { FakeGitHub, type FakeRepo, SITE } from './fake-github.ts';

export { SITE } from './fake-github.ts';

// The Publisher's command line, run as its own process.
export const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

// Most of a command's start-up is Node stripping the types of src/ and compiling
// it. This folder keeps the result between runs, so only the first pays for it;
// Node keys it by each file's content, so an edited file is never run stale.
const COMPILE_CACHE = join(import.meta.dirname, '..', 'node_modules', '.cache', 'node-compile');

// Slug format, written out independently of the Publisher (spec: 8 chars of
// a-z0-9 minus 0 o 1 l i).
export const SLUG_REGEX = /^[2-9a-hj-km-np-z]{8}$/;

// An independent oracle of the Link a slug gets (not the core's linkFor), so a
// change to how the core builds Links fails the tests.
export function linkFor(slug: string): string {
	return `${SITE.linkBase}/${slug}/`;
}

// Where an Artifact's page is in the Site's repo.
export const indexOf = (slug: string) => `${SITE.artifactFolder}/${slug}/index.html`;

// A page that passes every publish check for the Artifact at `link`. Tests
// change one thing in it to see one warning.
export function goodPage(link: string): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Good page</title>
<meta property="og:title" content="Good page">
<meta property="og:description" content="A page that passes every check.">
<meta property="og:url" content="${link}">
</head>
<body><p>hello</p></body>
</html>
`;
}

// The bytes of the Media file in makeFolder: a PNG header, CR LF, NUL, 0xff.
export const PHOTO = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0xff, 0xfe]);

// The Site's per-file size limit in bytes, from the Site config.
export const MAX_FILE_BYTES = SITE.maxFileMiB * 1024 * 1024;

// makeFileOf: a file of exactly that many bytes.
export function makeFileOf(path: string, bytes: number): string {
	writeFileSync(path, Buffer.alloc(bytes));
	return path;
}

// A path with `--` (such as a Site's smoke check 404 probe `smoke--404`):
// no Named Artifact may ever take it.
export const SMOKE_UNKNOWN_NAME = 'smoke--404';

export interface CliResult {
	code: number | null;
	stdout: string;
	stderr: string;
	lastLine: string; // the last stdout line
}

export interface World {
	fake: FakeGitHub;
	dir: string; // a scratch folder for inputs
	cwd: string; // where the CLI runs: neither the Publisher's folder nor the repo
	home: string; // HOME for the CLI: never the real one
	env: Record<string, string>;
	// stdin: what the CLI reads on stdin, then end of input (no stdin by default).
	run(args: string[], opts?: { cwd?: string; env?: Record<string, string>; stdin?: string | Buffer }): Promise<CliResult>;
	makeHtml(name?: string, title?: string): string;
	// An Artifact folder: a titled index.html and img/photo.png (odd bytes).
	makeFolder(name?: string): string;
}

// siteOf: a repo of the fake GitHub as the Publisher config names it.
export function siteOf(repo: FakeRepo): SiteTarget {
	return { owner: repo.owner, repo: repo.repo, branch: repo.branch };
}

export const PUBLIC_LINK_BASE = 'https://public.example';

// addPublicSite: a second Site, 'public', in a public repo with a Link base of
// its own. It shares the default Site's token unless it is given one.
export function addPublicSite(w: World, { branch = 'live', token = w.fake.token } = {}): FakeRepo {
	const repo = w.fake.addRepo({
		owner: 'your-org',
		repo: 'public-site',
		private: false,
		token,
		branch,
		site: { linkBase: PUBLIC_LINK_BASE, artifactFolder: 'pages', deployWorkflow: 'deploy.yml' },
	});
	saveSites({ default: 'main', sites: { main: siteOf(w.fake), public: siteOf(repo) } }, w.env);
	return repo;
}

// No token variable: only stored tokens and `gh` are left.
export const NO_ENV_TOKEN = { [ENV.token]: '' };

// The two fixtures below spell out where the credential store keeps tokens (its
// file and account names), as an independent oracle of src/credentials.ts.

// writeTokenFile: a stored token's file, as the store leaves it without an OS
// keyring: `site-<name>` for one Site's, `shared` for the shared one.
export function writeTokenFile(w: World, name: 'shared' | `site-${string}`, content: string, mode = 0o600): string {
	const folder = join(configFolder(w.env), 'credentials');
	mkdirSync(folder, { recursive: true, mode: 0o700 });
	const file = join(folder, `${name}.token`);
	writeFileSync(file, content);
	chmodSync(file, mode);
	return file;
}

// withKeyring: the environment in which the OS keyring is a file holding these
// tokens: `site:<name>` for one Site's, `shared` for the shared one.
export function withKeyring(w: World, tokens: Record<string, string>): Record<string, string> {
	const file = join(w.dir, 'keyring.json');
	writeFileSync(file, JSON.stringify(tokens));
	return { [ENV.testKeyring]: `file:${file}` };
}

// world: a fresh fake GitHub seeded with the Site, a scratch folder and an
// environment that can only reach the fake: the token and base URL point at
// it, HOME holds only the Publisher config (the fake's default repo as the default
// Site, 'main'), the OS keyring counts as unavailable, and PATH holds no `gh`.
// Torn down after the test.
export async function world(t: Pick<TestContext, 'after'>): Promise<World> {
	const fake = await new FakeGitHub().start();
	fake.seedSite();
	const dir = mkdtempSync(join(tmpdir(), 'artdrop-test-'));
	const cwd = join(dir, 'elsewhere');
	const home = join(dir, 'home');
	const emptyBin = join(dir, 'empty-bin');
	for (const d of [cwd, home, emptyBin]) mkdirSync(d);
	t.after(async () => {
		await fake.close();
		rmSync(dir, { recursive: true, force: true });
	});
	const env: Record<string, string> = {
		PATH: emptyBin,
		HOME: home,
		TMPDIR: dir,
		[ENV.token]: fake.token,
		[ENV.testKeyring]: 'unavailable',
		[ENV.apiUrl]: fake.url,
		[ENV.pollSecs]: '0',
		[ENV.runFindPolls]: '3',
		[ENV.runWaitPolls]: '10',
		NODE_COMPILE_CACHE: COMPILE_CACHE,
	};
	saveSites({ default: 'main', sites: { main: siteOf(fake) } }, env);
	return {
		fake,
		dir,
		cwd,
		home,
		env,
		run: (args, opts = {}) => runCli(args, opts.cwd ?? cwd, { ...env, ...opts.env }, opts.stdin),
		makeHtml(name = 'page.html', title = 'Test page') {
			const path = join(dir, name);
			writeFileSync(path, `<!doctype html><title>${title}</title><p>hello</p>\n`);
			return path;
		},
		makeFolder(name = 'folder') {
			const folder = join(dir, name);
			mkdirSync(join(folder, 'img'), { recursive: true });
			writeFileSync(join(folder, 'index.html'), '<!doctype html><title>Folder page</title><p>hello</p>\n');
			writeFileSync(join(folder, 'img', 'photo.png'), PHOTO);
			return folder;
		},
	};
}

// runCli: the real CLI, with exactly this environment (nothing inherited).
export function runCli(args: string[], cwd: string, env: Record<string, string>, stdin?: string | Buffer): Promise<CliResult> {
	return runProcess(process.execPath, [CLI, ...args], cwd, env, stdin);
}

// runProcess: any program, as runCli runs the CLI.
export function runProcess(program: string, args: string[], cwd: string, env: Record<string, string>, stdin?: string | Buffer): Promise<CliResult> {
	return new Promise((resolve, reject) => {
		const child = spawn(program, args, { cwd, env, stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
		let stdout = '';
		let stderr = '';
		// A CLI that exits before reading its stdin breaks the pipe: not a failure.
		child.stdin?.on('error', (e: NodeJS.ErrnoException) => {
			if (e.code !== 'EPIPE') reject(e);
		});
		child.stdin?.end(stdin);
		child.stdout!.setEncoding('utf8').on('data', (d) => (stdout += d));
		child.stderr!.setEncoding('utf8').on('data', (d) => (stderr += d));
		child.on('error', reject);
		child.on('close', (code) => {
			const lines = stdout.split('\n').filter((l) => l !== '');
			resolve({ code, stdout, stderr, lastLine: lines.at(-1) ?? '' });
		});
	});
}

// publishedSlug: the slug of the Artifact the commit at the branch's head adds.
export function publishedSlug(fake: FakeRepo): string | undefined {
	const prefix = `${fake.site.artifactFolder}/`;
	for (const path of fake.changedPaths(fake.head())) {
		const m = path.slice(prefix.length).match(/^([^/]+)\/index\.html$/);
		if (path.startsWith(prefix) && m) return m[1];
	}
	return undefined;
}
