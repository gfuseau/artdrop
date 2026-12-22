// Waiting for the deploy: done means live. Find the deploy workflow's run for
// the commit, then poll it until it completes. Only a successful run confirms
// the Link. A run cancelled because a newer push queued behind it is followed
// to the newest run on the branch that contains the commit (each run deploys
// its commit's whole Site), at most SUPERSEDE_FOLLOWS times. Anything else (a
// failed run, no run, the budget spent) ends in DeployUnconfirmed, which names
// the Link and the safe retry.

import type { Verb } from './change.ts';
import { DeployUnconfirmed } from './failures.ts';
import type { DeployRun, Repo } from './repo.ts';
import type { SiteConfig } from './site.ts';

export interface PollBudget {
	intervalMs: number;
	// Polls to find the run for the commit, then polls to wait for each run.
	findPolls: number;
	waitPolls: number;
}

// Cancelled runs followed to a newer one before giving up.
export const SUPERSEDE_FOLLOWS = 5;

// What landed: the change's verb, its Link and its commit.
export interface Landed {
	verb: Verb;
	link: string;
	commit: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForDeploy(repo: Repo, site: SiteConfig, landed: Landed, budget: PollBudget): Promise<void> {
	const unconfirmed = (reason: string) =>
		new DeployUnconfirmed({ ...landed, reason, workflow: site.deployWorkflow, branch: repo.branch });

	let run: DeployRun | undefined;
	for (let i = 0; i < budget.findPolls && !run; i++) {
		run = await repo.findDeployRun(site.deployWorkflow, landed.commit);
		if (!run) await sleep(budget.intervalMs);
	}
	if (!run) {
		throw unconfirmed(`no deploy run appeared for commit ${landed.commit}: check ${(await repo.repository()).webUrl}/actions/workflows/${site.deployWorkflow}`);
	}
	for (let follows = 0; ; follows++) {
		run = await waitForRun(repo, run, budget);
		if (run.status !== 'completed') throw unconfirmed(`gave up waiting for the deploy run: ${run.url}`);
		if (run.conclusion === 'success') return;
		if (run.conclusion !== 'cancelled') {
			throw unconfirmed(`the deploy run ended ${run.conclusion}: ${run.url}\nif only the smoke check failed, the Artifact may be live anyway.`);
		}
		const newer = follows < SUPERSEDE_FOLLOWS ? await newerRun(repo, site, landed.commit, run) : undefined;
		if (!newer) {
			throw unconfirmed(
				follows < SUPERSEDE_FOLLOWS
					? `the deploy run was cancelled and no newer run contains commit ${landed.commit}: ${run.url}`
					: `the deploy run was cancelled ${follows + 1} times by newer pushes; stopped following: ${run.url}`,
			);
		}
		run = newer;
	}
}

// waitForRun: the run once completed, or as last seen when the budget ran out.
async function waitForRun(repo: Repo, run: DeployRun, budget: PollBudget): Promise<DeployRun> {
	for (let i = 0; i < budget.waitPolls; i++) {
		run = await repo.getRun(run.id);
		if (run.status === 'completed') return run;
		await sleep(budget.intervalMs);
	}
	return run;
}

// newerRun: the newest run on the branch, newer than `cancelled`, whose commit
// contains `commit`.
async function newerRun(repo: Repo, site: SiteConfig, commit: string, cancelled: DeployRun): Promise<DeployRun | undefined> {
	for (const run of await repo.listDeployRuns(site.deployWorkflow)) {
		if (run.id === cancelled.id) return undefined; // older runs follow
		if (await repo.contains(commit, run.headSha)) return run;
	}
	return undefined;
}
