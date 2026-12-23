// Publisher config: everything the Publisher knows that is not a Site fact.
// The named Sites and which one a command targets, where the GitHub token comes
// from, and the environment hooks the tests use. Site facts (Link base, Artifact folder,
// size limit, deploy workflow) are not here: the Site declares them in its
// config file, which the GitHub adapter reads from the target branch.

import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { PollBudget } from './core/deploy.ts';
import type { GetFault } from './core/output.ts';
import { Failure } from './core/failures.ts';
import { isObject } from './core/json.ts';
import { isNamedFormat, NAMED_FORMAT_RULE } from './core/names.ts';
import { type CredentialStore, credentialStore, type FoundToken } from './credentials.ts';
import { replaceFile } from './replace-file.ts';

// Environment variables the Publisher reads. Only `token` and `site` are for
// everyday use; the rest are test hooks (the GitHub base URL is the tests' seam).
export const ENV = {
	token: 'ARTDROP_GITHUB_TOKEN',
	site: 'ARTDROP_SITE',
	apiUrl: 'ARTDROP_GITHUB_API_URL',
	pollSecs: 'ARTDROP_POLL_SECS',
	runFindPolls: 'ARTDROP_RUN_FIND_POLLS',
	runWaitPolls: 'ARTDROP_RUN_WAIT_POLLS',
	testSlugs: 'ARTDROP_TEST_SLUGS',
	// `fail:<n>` or `hang:<n>`: get's forced filesystem failure after n files.
	getFault: 'ARTDROP_TEST_GET_FAULT',
	// Stands in for the OS keyring: `unavailable`, or `file:<path>`.
	testKeyring: 'ARTDROP_TEST_KEYRING',
} as const;

// Where GitHub's API is, unless `apiUrl` says otherwise.
const GITHUB_API_URL = 'https://api.github.com';

type Env = Record<string, string | undefined>;

// configFolder: where this machine's config and stored credentials live:
// artdrop/ under XDG_CONFIG_HOME when that is set, on every OS, else in the
// OS's usual place for a program's config. The token files go there too.
export function configFolder(env: Env = process.env): string {
	if (env.XDG_CONFIG_HOME) return join(env.XDG_CONFIG_HOME, 'artdrop');
	const home = env.HOME || homedir();
	if (process.platform === 'win32') return join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'artdrop', 'Config');
	if (process.platform === 'darwin') return join(home, 'Library', 'Preferences', 'artdrop');
	return join(home, '.config', 'artdrop');
}

// --- Sites -----------------------------------------------------------------------

// A repository on GitHub.
export type GitHubRepo = Pick<SiteTarget, 'owner' | 'repo'>;

// What the Publisher needs to know of a Site: the repo and branch it writes
// Artifacts into. The rest, the Site declares itself.
export interface SiteTarget {
	owner: string;
	repo: string;
	branch: string;
}

// The Publisher config, as stored (config.json in configFolder). It holds no secret.
export interface Sites {
	// The Site a command targets when none is named.
	default?: string;
	sites: Record<string, SiteTarget>;
}

// isSiteName: a Site's name has the format of a Named Link's.
export const isSiteName = isNamedFormat;
export const SITE_NAME_RULE = NAMED_FORMAT_RULE;
// The rules of a Site's two other answers: parseRepo's, and a branch's.
export const REPO_RULE = 'give it as owner/repo';
export const BRANCH_RULE = 'a branch has a name';

// configuredSite: the Site of that name; undefined if there is none.
export function configuredSite({ sites }: Sites, name: string): SiteTarget | undefined {
	return Object.hasOwn(sites, name) ? sites[name] : undefined;
}

// defaultBranch: the branch of a Site when setup is given none: the one it
// already has, or main for a new Site.
export function defaultBranch(sites: Sites, name: string): string {
	return configuredSite(sites, name)?.branch ?? 'main';
}

// An owner or a repo as GitHub names them: one path segment of its API's URLs.
const GITHUB_NAME = /^(?!\.{1,2}$)[\w.-]+$/;

function configFile(env: Env): string {
	return join(configFolder(env), 'config.json');
}

// loadSites: the configured Sites (none if there is no config yet). A config
// file that can't be read as one is a failure, and is left as it is.
export function loadSites(env: Env = process.env): Sites {
	let stored: unknown;
	try {
		// Some editors begin a file with a byte order mark.
		stored = JSON.parse(readFileSync(configFile(env), 'utf8').replace(/^\uFEFF/, ''));
	} catch (e) {
		if (isMissing(e)) return { sites: {} };
		throw new Failure('config', `can't read the Publisher config ${configFile(env)}: ${(e as Error).message}`);
	}
	const malformed = (why: string) => new Failure('config', `malformed Publisher config ${configFile(env)}: ${why}`);
	if (!isObject(stored)) throw malformed('it must be an object');
	const { default: byDefault, sites = {} } = stored;
	if (byDefault !== undefined && typeof byDefault !== 'string') throw malformed('"default" must be the name of a Site');
	if (!isObject(sites)) throw malformed('"sites" must be an object');
	const read: Sites = { default: byDefault, sites: {} };
	for (const [name, site] of Object.entries(sites)) {
		if (!isSiteName(name)) throw malformed(`'${name}' is not a valid Site name: ${SITE_NAME_RULE}`);
		const { owner, repo, branch } = isObject(site) ? site : {};
		if (!isGitHubName(owner)) throw malformed(`the Site '${name}' needs an "owner"`);
		if (!isGitHubName(repo)) throw malformed(`the Site '${name}' needs a "repo", without its owner`);
		if (typeof branch !== 'string' || branch === '') throw malformed(`the Site '${name}' needs a "branch"`);
		read.sites[name] = { owner, repo, branch };
	}
	return read;
}

// saveSites: stores the Sites, in place of the ones stored before.
export function saveSites({ default: byDefault, sites }: Sites, env: Env = process.env): void {
	try {
		mkdirSync(configFolder(env), { recursive: true });
		const file = linkedFile(configFile(env));
		mkdirSync(dirname(file), { recursive: true });
		const mode = statSync(file, { throwIfNoEntry: false })?.mode;
		replaceFile(file, `${JSON.stringify({ default: byDefault, sites }, null, '\t')}\n`, mode && mode & 0o777);
	} catch (e) {
		throw new Failure('filesystem', `can't write the Publisher config ${configFile(env)}: ${(e as Error).message}`);
	}
}

// linkedFile: the file a symlink leads to, even one that doesn't exist yet, or
// the path itself: a config kept elsewhere, among someone's dotfiles say, is
// changed there.
function linkedFile(path: string): string {
	try {
		return realpathSync(path);
	} catch (e) {
		if (!isMissing(e)) throw e;
	}
	let target: string;
	try {
		target = readlinkSync(path);
	} catch (e) {
		if (isMissing(e)) return path;
		throw e;
	}
	return linkedFile(resolve(realpathSync(dirname(path)), target));
}

function isMissing(e: unknown): boolean {
	return (e as NodeJS.ErrnoException).code === 'ENOENT';
}

function isGitHubName(v: unknown): v is string {
	return typeof v === 'string' && GITHUB_NAME.test(v);
}

// parseRepo: a repository written owner/repo; undefined if it isn't one.
export function parseRepo(text: string): GitHubRepo | undefined {
	const [owner, repo, ...rest] = text.split('/');
	return isGitHubName(owner) && isGitHubName(repo) && rest.length === 0 ? { owner, repo } : undefined;
}

// targetSite: the Site a command targets: the one it names (`flag`, --site),
// else the one in ARTDROP_SITE, else the default Site.
export function targetSite(flag?: string, env: Env = process.env): SiteTarget & { site: string } {
	const { default: byDefault, sites } = loadSites(env);
	const names = Object.keys(sites);
	if (names.length === 0) throw new Failure('config', `no Site configured in ${configFile(env)}: add one with 'artdrop setup'`);
	const known = `the Sites configured are ${names.join(', ')}: name one of them, or add one with 'artdrop setup'`;
	const [name, from] =
		flag !== undefined ? [flag, '--site'] : env[ENV.site] ? [env[ENV.site], ENV.site] : [byDefault, `the default in ${configFile(env)}`];
	if (name === undefined) throw new Failure('config', `no default Site, and none named with --site or ${ENV.site}; ${known}`);
	if (!Object.hasOwn(sites, name)) throw new Failure('config', `unknown Site '${name}' (from ${from}); ${known}`);
	return { site: name, ...sites[name]! };
}

// targetSites: the Sites `status` reports on: the one named as for any other
// command, else every configured one.
export function targetSites(flag?: string, env: Env = process.env): string[] {
	const names = Object.keys(loadSites(env).sites);
	return flag === undefined && !env[ENV.site] && names.length > 0 ? names : [targetSite(flag, env).site];
}

// Deploy wait defaults: seconds between polls, polls to find the run for the
// commit, polls to wait for it. The deploy job times out after 20 minutes and
// may queue behind another deploy, so the wait is at least twice that: 45 minutes.
const POLL_SECS = 2;
const RUN_FIND_POLLS = 90;
const RUN_WAIT_POLLS = 1350;

export interface PublisherConfig extends SiteTarget {
	// The target Site's configured name.
	site: string;
	apiUrl: string;
	poll: PollBudget;
	// Slugs the random slug source hands out first (test hook).
	forcedSlugs: string[];
	// get's forced filesystem failure (test hook).
	getFault?: GetFault;
}

// loadConfig: the config for one command; `site` is the Site it names, if any.
export function loadConfig(site?: string, env: Env = process.env): PublisherConfig {
	// Only checked here, so a malformed one stops a command before it does anything.
	testKeyring(env[ENV.testKeyring]);
	return {
		...targetSite(site, env),
		apiUrl: (env[ENV.apiUrl] || GITHUB_API_URL).replace(/\/+$/, ''),
		poll: {
			intervalMs: number(env, ENV.pollSecs, POLL_SECS) * 1000,
			findPolls: number(env, ENV.runFindPolls, RUN_FIND_POLLS),
			waitPolls: number(env, ENV.runWaitPolls, RUN_WAIT_POLLS),
		},
		forcedSlugs: (env[ENV.testSlugs] ?? '').split(/\s+/).filter(Boolean),
		getFault: getFault(env[ENV.getFault]),
	};
}

function getFault(v?: string): GetFault | undefined {
	if (!v) return undefined;
	const m = v.match(/^(fail|hang):(\d+)$/);
	if (!m) throw new Failure('config', `${ENV.getFault} must be fail:<n> or hang:<n>, not '${v}'`);
	return { mode: m[1] as GetFault['mode'], after: Number(m[2]) };
}

function number(env: Env, name: string, fallback: number): number {
	const v = env[name];
	if (v === undefined || v === '') return fallback;
	const n = Number(v);
	if (!Number.isFinite(n) || n < 0) throw new Failure('config', `${name} must be a number >= 0, not '${v}'`);
	return n;
}

// --- Tokens ----------------------------------------------------------------------

// credentials: the tokens stored on this machine.
export function credentials(env: Env = process.env): CredentialStore {
	return credentialStore({ folder: join(configFolder(env), 'credentials'), testKeyring: testKeyring(env[ENV.testKeyring]) });
}

function testKeyring(v?: string): 'unavailable' | { file: string } | undefined {
	if (!v) return undefined;
	if (v === 'unavailable') return v;
	const file = v.match(/^file:(.+)$/)?.[1];
	if (!file) throw new Failure('config', `${ENV.testKeyring} must be unavailable or file:<path>, not '${v}'`);
	return { file };
}

// isToken: whether the text can be a token. Anything else can't go in a
// request header, and the error would quote it.
export function isToken(text: string): boolean {
	return /^[\x21-\x7e]+$/.test(text);
}

// foundToken: the token for a Site, and where it came from. The first found, in
// this order: the environment variable, the Site's stored token, the shared
// stored token, `gh auth token`.
export async function foundToken(site: string, env: Env = process.env): Promise<FoundToken> {
	const found = await findToken(site, env);
	if (!found) throw new Failure('auth', `no GitHub token for the Site '${site}': set ${ENV.token}, store one with 'artdrop setup', or log in with gh`);
	return found;
}

// findToken: as foundToken, but undefined when there is none.
export async function findToken(site: string, env: Env = process.env): Promise<FoundToken | undefined> {
	const found = await anyToken(site, env);
	if (found && !isToken(found.token)) throw new Failure('auth', `${found.source} holds something that is not a token`);
	return found;
}

// tokenFromEnv: the token in the environment variable; undefined if it holds none.
export function tokenFromEnv(env: Env = process.env): string | undefined {
	return env[ENV.token]?.trim() || undefined;
}

async function anyToken(site: string, env: Env): Promise<FoundToken | undefined> {
	const fromEnv = tokenFromEnv(env);
	if (fromEnv) return { token: fromEnv, source: `the ${ENV.token} environment variable` };
	const store = credentials(env);
	const stored = (await store.read({ site })) ?? (await store.read('shared'));
	if (stored) return stored;
	const fromGh = await new Promise<string>((resolve) =>
		execFile('gh', ['auth', 'token'], { env: env as NodeJS.ProcessEnv }, (err, stdout) => resolve(err ? '' : stdout.trim())),
	);
	return fromGh ? { token: fromGh, source: '`gh auth token`' } : undefined;
}
