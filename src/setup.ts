// `artdrop setup`: saves a Site and where its token comes from, then checks
// that token on GitHub (status.ts). The answers come from options and stdin;
// in a terminal, prompts (setup-prompts.ts) ask for the ones not given.
// Everything is checked before anything is saved.

import { credentials, ENV, findToken, type FoundToken, isSiteName, isToken, loadSites, parseRepo, saveSites, SITE_NAME_RULE } from './config.ts';
import { reportOn, type SiteReport } from './status.ts';
import { UsageError } from './usage-error.ts';

export interface SetupFlags {
	site?: string;
	repo?: string;
	branch?: string;
	default?: boolean;
	'token-stdin'?: boolean;
	'shared-token'?: boolean;
}

export interface Answers {
	site: string;
	// owner/repo
	repo: string;
	branch: string;
	// Make it the default Site; the first Site becomes it anyway.
	makeDefault: boolean;
	// Use the token shared by every Site rather than one of the Site's own.
	shared: boolean;
	// The token to store; without it, one already on this machine is used.
	token?: string;
}

export interface SetupResult {
	report: SiteReport;
	warnings: string[];
}

// setup: undefined if the user left the prompts; nothing is saved then.
export async function setup(flags: SetupFlags): Promise<SetupResult | undefined> {
	// Read first: a config that can't be read stops here, before any question.
	const sites = loadSites();
	const given = await answersGiven(flags);
	const terminal = process.stdin.isTTY && process.stdout.isTTY;
	const answers = terminal ? await (await import('./setup-prompts.ts')).ask(given, sites) : complete(given);
	return answers && save(answers);
}

// answersGiven: the answers the options and stdin hold, each one checked.
async function answersGiven(flags: SetupFlags): Promise<Partial<Answers>> {
	const { site, repo, branch } = flags;
	if (site !== undefined && !isSiteName(site)) throw new UsageError(`--site: '${site}' is not a valid Site name: ${SITE_NAME_RULE}`);
	if (repo !== undefined && !parseRepo(repo)) throw new UsageError(`--repo: '${repo}' is not a GitHub repository: give it as owner/repo`);
	if (branch === '') throw new UsageError('--branch: a branch has a name');
	return { site, repo, branch, makeDefault: flags.default, shared: flags['shared-token'], token: flags['token-stdin'] ? await tokenFromStdin() : undefined };
}

async function tokenFromStdin(): Promise<string> {
	if (process.stdin.isTTY) throw new UsageError('--token-stdin reads a pipe, and a terminal would show the token: leave the option out to be asked for it');
	const chunks: Buffer[] = [];
	for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
	const token = Buffer.concat(chunks).toString('utf8').trim();
	if (token === '') throw new UsageError('--token-stdin: stdin holds no token');
	if (!isToken(token)) throw new UsageError('--token-stdin: stdin holds something that is not a token');
	return token;
}

// complete: the answers with nobody to ask.
function complete({ site, repo, branch = 'main', makeDefault = false, shared = false, token }: Partial<Answers>): Answers {
	if (site === undefined || repo === undefined) {
		const missing = [site === undefined && '--site', repo === undefined && '--repo'].filter(Boolean).join(' and ');
		throw new UsageError(`${missing} missing: give it as an option, or run 'artdrop setup' in a terminal to be asked`);
	}
	return { site, repo, branch, makeDefault, shared, token };
}

async function save({ site, repo, branch, makeDefault, shared, token }: Answers): Promise<SetupResult> {
	const store = credentials();
	let given: FoundToken | undefined;
	if (token !== undefined) {
		given = { token, source: await store.write(shared ? 'shared' : { site }, token) };
	} else if (shared) {
		if (!(await store.read('shared'))) throw new UsageError('no shared token is stored yet: pipe one in with --token-stdin');
	} else if (!(await findToken(site))) {
		throw new UsageError(`no GitHub token for the Site '${site}': pipe one in with --token-stdin, or run 'artdrop setup' in a terminal to be asked`);
	}
	const saved = loadSites();
	const hasDefault = saved.default !== undefined && Object.hasOwn(saved.sites, saved.default);
	saveSites({ default: makeDefault || !hasDefault ? site : saved.default, sites: { ...saved.sites, [site]: { ...parseRepo(repo)!, branch } } });
	// The Site's own token would be used before the shared one.
	if (shared) await store.remove({ site });
	const warnings = given && process.env[ENV.token]?.trim() ? [`${ENV.token} is set: commands use it, not the token just stored`] : [];
	return { report: await reportOn(site, given), warnings };
}
