// What a token can do on a Site's repo, found by doing it: each permission the
// Publisher needs is used once, and nothing is published (the one write is a
// blob no commit holds, so no branch moves). It returns facts only: how to
// word them, and what to do about a failure, is the caller's.

import { Failure } from './failures.ts';
import type { Repo } from './repo.ts';

// The checks, in the order they run, and the GitHub permission each one needs.
export const PERMISSIONS = {
	repository: 'Metadata: Read',
	branch: 'Contents: Read',
	'site-config': 'Contents: Read',
	'deploy-runs': 'Actions: Read',
	write: 'Contents: Read and write',
} as const;

// What a token must be given to pass them all: a write permission includes its
// read one, and GitHub adds Metadata by itself.
export const TOKEN_PERMISSIONS: readonly string[] = [...new Set<string>(Object.values(PERMISSIONS))].filter(
	(p, _i, all) => p !== PERMISSIONS.repository && !all.includes(`${p} and write`),
);

export type CheckName = keyof typeof PERMISSIONS;

export interface Check {
	name: CheckName;
	// Skipped: it needs what a failed check would have given.
	outcome: 'ok' | 'failed' | 'skipped';
	// Why, when it failed.
	failure?: Failure;
}

export interface SiteStatus {
	// Whether anyone can see the repo; undefined if it could not be read.
	visibility?: 'private' | 'public';
	// The base of the Site's Links, from site.config.json; undefined if the Site config could not be read.
	linkBase?: string;
	// The Site's deploy workflow file; undefined if the Site config could not be read.
	deployWorkflow?: string;
	// Every check, in order.
	checks: Check[];
}

// uncheckedStatus: the status of a Site nothing could be asked about.
export function uncheckedStatus(): SiteStatus {
	return { checks: (Object.keys(PERMISSIONS) as CheckName[]).map((name) => ({ name, outcome: 'skipped' })) };
}

export async function checkSite(repo: Repo): Promise<SiteStatus> {
	const status = uncheckedStatus();
	// check: runs one check; undefined if it failed.
	const check = async <T>(name: CheckName, run: () => Promise<T>): Promise<T | undefined> => {
		const entry = status.checks.find((c) => c.name === name)!;
		try {
			const answer = await run();
			entry.outcome = 'ok';
			return answer;
		} catch (e) {
			if (!(e instanceof Failure)) throw e;
			entry.outcome = 'failed';
			entry.failure = e;
			return undefined;
		}
	};
	const repository = await check('repository', () => repo.repository());
	if (!repository) return status;
	status.visibility = repository.private ? 'private' : 'public';
	const head = await check('branch', () => repo.head());
	const site = head && (await check('site-config', () => repo.readSiteConfig(head.commit)));
	if (site) {
		status.linkBase = site.linkBase;
		status.deployWorkflow = site.deployWorkflow;
		await check('deploy-runs', () => repo.listDeployRuns(site.deployWorkflow));
	}
	await check('write', () => repo.probeWrite());
	return status;
}
