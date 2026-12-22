// The report on a Site that `artdrop status` and the end of `artdrop setup`
// print: where its token comes from, what that token can do (core/status.ts)
// and whether its repository is public.

import { foundToken, loadConfig, loadSites, type SiteTarget } from './config.ts';
import { Failure, GitHubFailure } from './core/failures.ts';
import { SITE_CONFIG_PATH } from './core/site.ts';
import { type Check, checkSite, PERMISSIONS, type SiteStatus, uncheckedStatus } from './core/status.ts';
import type { FoundToken } from './credentials.ts';
import { GitHub } from './github.ts';

export interface SiteReport extends SiteTarget, SiteStatus {
	// The Site's configured name.
	site: string;
	isDefault: boolean;
	// Where the token comes from, or why there is none to use.
	token: { source: string } | { failure: Failure };
	// Whether there is a token and every check passed.
	ok: boolean;
}

// reportOn: checks one configured Site, with this token or else the one a
// command would use.
export async function reportOn(name: string, given?: FoundToken): Promise<SiteReport> {
	const { site, owner, repo, branch, apiUrl } = loadConfig(name);
	const about = { site, owner, repo, branch, isDefault: loadSites().default === site };
	let found: FoundToken;
	try {
		found = given ?? (await foundToken(site));
	} catch (e) {
		if (!(e instanceof Failure)) throw e;
		return { ...about, token: { failure: e }, ...uncheckedStatus(), ok: false };
	}
	const status = await checkSite(new GitHub({ apiUrl, owner, repo, branch, token: found.token }));
	return { ...about, token: { source: found.source }, ...status, ok: status.checks.every((c) => c.outcome === 'ok') };
}

// reportLines: the report as a person reads it.
export function reportLines(r: SiteReport): string[] {
	const lines = [`${r.site}${r.isDefault ? ' (default)' : ''}: ${r.owner}/${r.repo}, branch ${r.branch}`];
	const add = (outcome: Check['outcome'], what: string, why: string[] = []) =>
		lines.push(`  ${{ ok: 'ok  ', failed: 'FAIL', skipped: 'skip' }[outcome]}  ${what}`, ...why.map((line) => `          ${line}`));
	if ('source' in r.token) add('ok', `token from ${r.token.source}`);
	else add('failed', 'find a token', [r.token.failure.message]);
	const labels = {
		repository: `read the repository${r.visibility ? `: ${r.visibility}` : ''}`,
		branch: `read the branch ${r.branch}`,
		'site-config': `read ${SITE_CONFIG_PATH}${r.linkBase ? `: ${r.linkBase}` : ''}`,
		'deploy-runs': `list the runs of ${r.deployWorkflow ?? 'the deploy workflow'}`,
		write: 'write a blob (nothing is published)',
	};
	for (const check of r.checks) add(check.outcome, labels[check.name], check.failure && [check.failure.message, ...toFix(r, check)]);
	return lines;
}

// reportJson: the report as a program reads it (README.md lists the fields).
export function reportJson(r: SiteReport): object {
	return {
		site: r.site,
		default: r.isDefault,
		target: { owner: r.owner, repo: r.repo, branch: r.branch },
		visibility: r.visibility ?? null,
		linkBase: r.linkBase ?? null,
		token: 'source' in r.token ? { source: r.token.source } : { source: null, error: r.token.failure.message },
		checks: r.checks.map((check) => ({
			name: check.name,
			outcome: check.outcome,
			...(check.failure && { error: [check.failure.message, ...toFix(r, check)].join('\n') }),
		})),
		ok: r.ok,
	};
}

// toFix: what to fix after a failed check, where GitHub's refusal says it.
// GitHub answers 404 both for what doesn't exist and for what the token can't see.
function toFix(r: SiteReport, { name, failure }: Check): string[] {
	const status = failure instanceof GitHubFailure ? failure.status : undefined;
	if (status === 401) return ["the token is invalid, revoked or expired: create a new one and save it with 'artdrop setup'"];
	if (status !== 403 && status !== 404) return [];
	const missing = `missing permission: ${PERMISSIONS[name]} on ${r.owner}/${r.repo}`;
	if (status === 403) return [missing];
	if (name === 'repository') return [`there is no repository ${r.owner}/${r.repo}, or the token has no access to it`];
	if (name === 'branch') return [`there is no branch '${r.branch}', or ${missing}`];
	if (name === 'deploy-runs') return [`there is no workflow ${r.deployWorkflow}, or ${missing}`];
	return [missing];
}

// publicNotice: what a public repository means for the Site's Links; none for
// a private one.
export function publicNotice(r: SiteReport): string | undefined {
	if (r.visibility !== 'public') return undefined;
	return `the Site '${r.site}' is in a public repository: its Artifacts stay noindex, but anyone can find their Links on GitHub, so they are not strictly Unlisted`;
}
