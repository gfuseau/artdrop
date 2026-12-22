// The questions `artdrop setup` asks in a terminal: only for the answers its
// options didn't give. What to do with the answers is setup.ts's.

import { confirm, intro, isCancel, log, password, select, text } from '@clack/prompts';
import { credentials, findToken, isSiteName, isToken, parseRepo, type Sites, SITE_NAME_RULE } from './config.ts';
import { Failure } from './core/failures.ts';
import type { Answers } from './setup.ts';

class Cancelled extends Error {}

// answered: a prompt's answer; Ctrl-C or Esc leaves the prompts.
async function answered<T>(prompt: Promise<T>): Promise<Exclude<T, symbol>> {
	const answer = await prompt;
	if (isCancel(answer)) throw new Cancelled();
	return answer as Exclude<T, symbol>;
}

// ask: every answer; undefined if the user left.
export async function ask(given: Partial<Answers>, configured: Sites): Promise<Answers | undefined> {
	try {
		return await questions(given, configured);
	} catch (e) {
		if (e instanceof Cancelled) return undefined;
		throw e;
	}
}

async function questions(given: Partial<Answers>, { default: byDefault, sites }: Sites): Promise<Answers> {
	const names = Object.keys(sites);
	intro('artdrop setup');
	const site =
		given.site ??
		(await answered(
			text({
				message: names.length > 0 ? `The Site's name (configured: ${names.join(', ')}; name one to update it)` : "The Site's name",
				validate: (v = '') => (isSiteName(v) ? undefined : SITE_NAME_RULE),
			}),
		));
	const before = Object.hasOwn(sites, site) ? sites[site] : undefined;
	const repo =
		given.repo ??
		(await answered(
			text({
				message: 'Its GitHub repository',
				placeholder: 'owner/repo',
				initialValue: before && `${before.owner}/${before.repo}`,
				validate: (v = '') => (parseRepo(v) ? undefined : 'give it as owner/repo'),
			}),
		));
	const branch =
		given.branch ??
		(await answered(text({ message: 'The branch it deploys from', initialValue: before?.branch ?? 'main', validate: (v) => (v ? undefined : 'a branch has a name') })));
	const isDefault = byDefault === undefined || byDefault === site;
	const makeDefault = given.makeDefault ?? (isDefault || (await answered(confirm({ message: `Make it the default Site, in place of ${byDefault}?`, initialValue: false }))));
	return { site, repo, branch, makeDefault, ...(await askToken(site, given.shared)) };
}

type Choice = 'keep' | 'stored-shared' | 'own' | 'shared';

// askToken: which token the Site uses: one already on this machine (gh's own
// included), or a new one, for this Site or for all.
async function askToken(site: string, sharedOnly = false): Promise<Pick<Answers, 'shared' | 'token'>> {
	const found = sharedOnly ? undefined : await known(() => findToken(site));
	const stored = await known(() => credentials().read('shared'));
	const options: { value: Choice; label: string }[] = [];
	if (found) options.push({ value: 'keep', label: `Keep the one from ${found.source}` });
	if (stored && stored.source !== found?.source) options.push({ value: 'stored-shared', label: `The shared one, from ${stored.source}` });
	if (!sharedOnly) options.push({ value: 'own', label: 'A new token, for this Site only' });
	options.push({ value: 'shared', label: 'A new token, shared by every Site' });
	const choice = await answered(select<Choice>({ message: 'Which GitHub token does it use?', options }));
	if (choice === 'keep') return { shared: false };
	if (choice === 'stored-shared') return { shared: true };
	const token = await answered(
		password({
			message: 'Paste the token (it stays hidden). It needs Contents: Read and write, and Actions: Read',
			validate: (v = '') => (isToken(v.trim()) ? undefined : 'that is not a token'),
		}),
	);
	return { shared: choice === 'shared', token: token.trim() };
}

// known: a token already on this machine. One that can't be read (a file
// others can read, say) is told, and can still be replaced.
async function known<T>(find: () => Promise<T | undefined>): Promise<T | undefined> {
	try {
		return await find();
	} catch (e) {
		if (!(e instanceof Failure)) throw e;
		log.warn(e.message);
		return undefined;
	}
}
