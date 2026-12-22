// Publisher config: everything the Publisher knows that is not a Site fact.
// The target repo and branch, where its GitHub token comes from, and the
// environment hooks the tests use. Site facts (Link base, Artifact folder,
// size limit, deploy workflow) are not here: the Site declares them in its
// config file, which the GitHub adapter reads from the target branch.

import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { PollBudget } from './core/deploy.ts';
import type { GetFault } from './core/output.ts';
import { Failure } from './core/failures.ts';
import { GITHUB_API_URL } from './github.ts';

// The repo and branch the Publisher writes Artifacts into.
export const TARGET = { owner: 'gfuseau', repo: 'artifacts', branch: 'main' } as const;

// Environment variables the Publisher reads. Only `token` is for everyday use;
// the rest are test hooks (the GitHub base URL is the tests' seam).
export const ENV = {
	token: 'ARTIFACT_GITHUB_TOKEN',
	apiUrl: 'ARTIFACT_GITHUB_API_URL',
	pollSecs: 'ARTIFACT_POLL_SECS',
	runFindPolls: 'ARTIFACT_RUN_FIND_POLLS',
	runWaitPolls: 'ARTIFACT_RUN_WAIT_POLLS',
	testSlugs: 'ARTIFACT_TEST_SLUGS',
	// `fail:<n>` or `hang:<n>`: get's forced filesystem failure after n files.
	getFault: 'ARTIFACT_TEST_GET_FAULT',
} as const;

// Where the token comes from, in this order (decided in #30): the env var
// ARTIFACT_GITHUB_TOKEN, else this user-only file (mode 600, surrounding
// whitespace trimmed), else `gh auth token`.
export const TOKEN_FILE = '.config/artifact/token'; // under the home directory

// Deploy wait defaults: seconds between polls, polls to find the run for the
// commit, polls to wait for it. The deploy job times out after 20 minutes and
// may queue behind another deploy, so the wait is at least twice that: 45 minutes.
const POLL_SECS = 2;
const RUN_FIND_POLLS = 90;
const RUN_WAIT_POLLS = 1350;

export interface PublisherConfig {
	owner: string;
	repo: string;
	branch: string;
	apiUrl: string;
	poll: PollBudget;
	// Slugs the random slug source hands out first (test hook).
	forcedSlugs: string[];
	// get's forced filesystem failure (test hook).
	getFault?: GetFault;
}

type Env = Record<string, string | undefined>;

export function loadConfig(env: Env = process.env): PublisherConfig {
	return {
		...TARGET,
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

// foundToken: the first token found, in the order above, and where it came from.
export async function foundToken(env: Env = process.env): Promise<{ token: string; source: string }> {
	const fromEnv = env[ENV.token]?.trim();
	if (fromEnv) return { token: fromEnv, source: `the ${ENV.token} environment variable` };
	const file = join(env.HOME || homedir(), TOKEN_FILE);
	let text: string | undefined;
	try {
		const st = await stat(file);
		if (st.mode & 0o077) throw new Failure('auth', `${file} is readable by other users: run chmod 600 ${file}`);
		text = await readFile(file, 'utf8');
	} catch (e) {
		if (e instanceof Failure) throw e;
		if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Failure('auth', `can't read ${file}: ${(e as Error).message}`);
	}
	if (text?.trim()) return { token: text.trim(), source: `the file ${file}` };
	const fromGh = await new Promise<string>((resolve) =>
		execFile('gh', ['auth', 'token'], { env: env as NodeJS.ProcessEnv }, (err, stdout) => resolve(err ? '' : stdout.trim())),
	);
	if (fromGh) return { token: fromGh, source: '`gh auth token`' };
	throw new Failure('auth', `no GitHub token: set ${ENV.token}, put one in ~/${TOKEN_FILE} (mode 600), or log in with gh`);
}

export async function githubToken(env: Env = process.env): Promise<string> {
	return (await foundToken(env)).token;
}
