#!/usr/bin/env node
// check-token: proves the Publisher's GitHub token works for everything it
// does, without publishing anything. `pnpm run check-token`.
//   It checks the Site a command would target without --site.
//   1. finds the token and says where it came from (config.ts, the same lookup)
//   2. reads the repo and branch (Contents read)
//   3. lists the deploy workflow's runs (Actions read)
//   4. writes an unreferenced blob (Contents write): no ref moves
// Each failure names the permission that is missing. Exit 0 when all pass.

import { foundToken, loadConfig } from './config.ts';
import { Failure, GitHubFailure } from './core/failures.ts';
import { GitHub } from './github.ts';

function say(line: string): void {
	process.stdout.write(`${line}\n`);
}

// step: runs one check; on a GitHub refusal, names the permission to fix.
async function step<T>(label: string, permission: string, run: () => Promise<T>): Promise<T> {
	try {
		const result = await run();
		say(`ok   ${label}`);
		return result;
	} catch (e) {
		const why = e instanceof Failure ? e.message : String(e);
		const status = e instanceof GitHubFailure ? e.status : undefined;
		const hint =
			status === 401
				? 'the token is invalid, revoked or expired: create a new one (docs/setup.md)'
				: status === 403 || status === 404
					? `missing permission: ${permission}, or the token is not scoped to the repository`
					: `needs: ${permission}`;
		process.stderr.write(`FAIL ${label}\n  ${why}\n  ${hint}\n`);
		process.exit(1);
	}
}

const config = await step('Site configured', "a Site ('artdrop setup')", async () => loadConfig());
const { token } = await step('GitHub token found', 'a token (see docs/setup.md)', async () => {
	const found = await foundToken(config.site);
	say(`     from ${found.source}`);
	return found;
});
const repo = new GitHub({ ...config, token });
const head = await step(`read ${config.owner}/${config.repo}@${config.branch}`, 'Contents: Read', () => repo.head());
const site = await step('read site.config.json', 'Contents: Read', () => repo.readSiteConfig(head.commit));
await step(`list runs of the deploy workflow ${site.deployWorkflow}`, 'Actions: Read', () => repo.listDeployRuns(site.deployWorkflow));
await step('write an unreferenced blob (nothing is published)', 'Contents: Read and write', () => repo.probeWrite());
say('The token can do everything the Publisher needs.');
