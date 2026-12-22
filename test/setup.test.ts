// `artdrop setup` without a terminal: options and --token-stdin save a Site and
// its token, then the token is checked on GitHub as `artdrop status` does.
// The prompts of a terminal only fill in the same answers.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { configFolder, saveSites } from '../src/config.ts';
import type { FakeRepo } from './fake-github.ts';
import { type CliResult, linkFor, NO_ENV_TOKEN, publishedSlug, siteOf, withKeyring, type World, world, writeTokenFile } from './helpers.ts';

const REPO = 'your-name/your-site';

// freshMachine: the environment of a machine with no Site and no token.
function freshMachine(w: World): Record<string, string> {
	return { ...NO_ENV_TOKEN, XDG_CONFIG_HOME: join(w.dir, 'fresh') };
}

// The config as it is on disk; undefined if there is none.
function savedConfig(w: World, env: Record<string, string> = {}): unknown {
	const file = join(configFolder({ ...w.env, ...env }), 'config.json');
	return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
}

// The tokens in the keyring of withKeyring.
function keyringTokens(w: World): unknown {
	return JSON.parse(readFileSync(join(w.dir, 'keyring.json'), 'utf8'));
}

function tokenFile(w: World, name: string, env: Record<string, string> = {}): string {
	return join(configFolder({ ...w.env, ...env }), 'credentials', `${name}.token`);
}

function addRepo(w: World, isPrivate: boolean): FakeRepo {
	return w.fake.addRepo({ owner: 'your-org', repo: 'other-site', private: isPrivate, token: 'other-token-for-tests', branch: 'live' });
}

function assertNothingSaved(w: World, r: CliResult, env: Record<string, string>): void {
	assert.equal(r.code, 2, r.stderr);
	assert.equal(r.stdout, '');
	assert.equal(savedConfig(w, env), undefined);
	assert.ok(!existsSync(join(configFolder({ ...w.env, ...env }), 'credentials')));
	assert.deepEqual(w.fake.requests, []);
}

test('setup: the first Site is saved as the default, its token goes to the OS keyring and is checked, and publish then works', async (t) => {
	const w = await world(t);
	const env = { ...freshMachine(w), ...withKeyring(w, {}) };
	const r = await w.run(['setup', '--site', 'blog', '--repo', REPO, '--token-stdin'], { env, stdin: `${w.fake.token}\n` });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.equal(r.stderr, '');
	assert.deepEqual(savedConfig(w, env), { default: 'blog', sites: { blog: { owner: 'your-name', repo: 'your-site', branch: 'main' } } });
	assert.deepEqual(keyringTokens(w), { 'site:blog': w.fake.token });
	assert.ok(!existsSync(tokenFile(w, 'site-blog', env)));
	assert.match(r.stdout, /^blog \(default\): your-name\/your-site, branch main$/m);
	assert.match(r.stdout, /token from the OS keyring \(artdrop, site:blog\)/);
	assert.match(r.stdout, /ok    write a blob/);
	assert.doesNotMatch(r.stdout, /agent skill/);
	assert.ok(!(r.stdout + r.stderr).includes(w.fake.token));
	const p = await w.run(['publish', w.makeHtml()], { env });
	assert.equal(p.code, 0, p.stderr);
	assert.equal(p.lastLine, linkFor(publishedSlug(w.fake)!));
});

test('setup: without an OS keyring the token goes to a user-only file in a user-only folder, and publish then works', async (t) => {
	const w = await world(t);
	const env = { ...freshMachine(w), ARTDROP_TEST_KEYRING: 'unavailable' };
	const r = await w.run(['setup', '--site', 'blog', '--repo', REPO, '--token-stdin'], { env, stdin: w.fake.token });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	const file = tokenFile(w, 'site-blog', env);
	assert.ok(r.stdout.includes(`token from the file ${file}`), r.stdout);
	assert.equal(readFileSync(file, 'utf8').trim(), w.fake.token);
	if (process.platform !== 'win32') {
		assert.equal(statSync(file).mode & 0o777, 0o600);
		assert.equal(statSync(join(file, '..')).mode & 0o777, 0o700);
	}
	assert.equal((await w.run(['publish', w.makeHtml()], { env })).code, 0);
});

test('setup: a new token replaces one in a file other users can read, and the file becomes user-only', { skip: process.platform === 'win32' }, async (t) => {
	const w = await world(t);
	const file = writeTokenFile(w, 'site-main', 'old-token', 0o644);
	const r = await w.run(['setup', '--site', 'main', '--repo', REPO, '--token-stdin'], { env: NO_ENV_TOKEN, stdin: w.fake.token });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.equal(statSync(file).mode & 0o777, 0o600);
	assert.equal(readFileSync(file, 'utf8').trim(), w.fake.token);
});

test('setup: a token that goes to the OS keyring leaves no older copy in a file', async (t) => {
	const w = await world(t);
	const file = writeTokenFile(w, 'site-main', 'old-token');
	const env = { ...NO_ENV_TOKEN, ...withKeyring(w, { shared: 'kept' }) };
	const r = await w.run(['setup', '--site', 'main', '--repo', REPO, '--token-stdin'], { env, stdin: w.fake.token });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.deepEqual(keyringTokens(w), { shared: 'kept', 'site:main': w.fake.token });
	assert.ok(!existsSync(file));
});

for (const where of ['keyring', 'files'] as const) {
	test(`setup: --shared-token stores one token for every Site and drops this Site's own (${where})`, async (t) => {
		const w = await world(t);
		const repo = w.fake.addRepo({ owner: 'your-org', repo: 'other-site', private: true, token: w.fake.token });
		const env = { ...NO_ENV_TOKEN, ...(where === 'keyring' ? withKeyring(w, { 'site:other': 'old-token', 'site:third': 'untouched' }) : {}) };
		if (where === 'files') writeTokenFile(w, 'site-other', 'old-token');
		const r = await w.run(['setup', '--site', 'other', '--repo', 'your-org/other-site', '--shared-token', '--token-stdin'], { env, stdin: w.fake.token });
		assert.equal(r.code, 0, r.stdout + r.stderr);
		if (where === 'keyring') assert.deepEqual(keyringTokens(w), { shared: w.fake.token, 'site:third': 'untouched' });
		else {
			assert.equal(readFileSync(tokenFile(w, 'shared'), 'utf8').trim(), w.fake.token);
			assert.ok(!existsSync(tokenFile(w, 'site-other')));
		}
		for (const site of ['main', 'other']) assert.equal((await w.run(['publish', w.makeHtml(), 'poster', '--site', site], { env })).code, 0);
		assert.equal(publishedSlug(repo), 'poster');
	});
}

test('setup: --shared-token without a new token makes the Site use the shared one already stored', async (t) => {
	const w = await world(t);
	writeTokenFile(w, 'shared', w.fake.token);
	writeTokenFile(w, 'site-main', 'old-token');
	const r = await w.run(['setup', '--site', 'main', '--repo', REPO, '--shared-token'], { env: NO_ENV_TOKEN });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.ok(r.stdout.includes(`token from the file ${tokenFile(w, 'shared')}`), r.stdout);
	assert.ok(!existsSync(tokenFile(w, 'site-main')));
});

test('setup: --shared-token with no shared token stored or given exits 2 and saves nothing', async (t) => {
	const w = await world(t);
	const env = freshMachine(w);
	const r = await w.run(['setup', '--site', 'blog', '--repo', REPO, '--shared-token'], { env });
	assertNothingSaved(w, r, env);
	assert.match(r.stderr, /no shared token.*--token-stdin/);
});

test('setup: another Site leaves the default as it is, unless --default is given; --branch names its branch', async (t) => {
	const w = await world(t);
	const repo = addRepo(w, true);
	const args = ['setup', '--site', 'other', '--repo', 'your-org/other-site', '--branch', 'live', '--token-stdin'];
	const added = await w.run(args, { stdin: repo.token });
	assert.equal(added.code, 0, added.stdout + added.stderr);
	const sites = { main: { owner: 'your-name', repo: 'your-site', branch: 'main' }, other: { owner: 'your-org', repo: 'other-site', branch: 'live' } };
	assert.deepEqual(savedConfig(w), { default: 'main', sites });
	const asDefault = await w.run([...args, '--default'], { stdin: repo.token });
	assert.equal(asDefault.code, 0, asDefault.stdout + asDefault.stderr);
	assert.deepEqual(savedConfig(w), { default: 'other', sites });
});

test('setup: an existing Site is updated, and ARTDROP_SITE changes nothing about which one', async (t) => {
	const w = await world(t);
	const repo = addRepo(w, true);
	const r = await w.run(['setup', '--site', 'main', '--repo', 'your-org/other-site', '--branch', 'live', '--token-stdin'], { env: { ARTDROP_SITE: 'elsewhere' }, stdin: repo.token });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.deepEqual(savedConfig(w), { default: 'main', sites: { main: { owner: 'your-org', repo: 'other-site', branch: 'live' } } });
	assert.deepEqual(w.fake.requestsTo(w.fake), []);
});

test("setup: replacing a configured Site's token without --branch keeps its branch", async (t) => {
	const w = await world(t);
	const repo = addRepo(w, true);
	const sites = { other: siteOf(repo) };
	saveSites({ default: 'other', sites }, w.env);
	const r = await w.run(['setup', '--site', 'other', '--repo', 'your-org/other-site', '--token-stdin'], { env: NO_ENV_TOKEN, stdin: repo.token });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.match(r.stdout, /your-org\/other-site, branch live$/m);
	assert.deepEqual(savedConfig(w), { default: 'other', sites: { other: { owner: 'your-org', repo: 'other-site', branch: 'live' } } });
});

test('setup: the token given is the one checked, not ARTDROP_GITHUB_TOKEN, which is said to win afterwards', async (t) => {
	const w = await world(t);
	const good = await w.run(['setup', '--site', 'main', '--repo', REPO, '--token-stdin'], { env: { ARTDROP_GITHUB_TOKEN: 'wrong-token' }, stdin: w.fake.token });
	assert.equal(good.code, 0, good.stdout + good.stderr);
	assert.match(good.stderr, /^artdrop: ARTDROP_GITHUB_TOKEN is set/);
	const bad = await w.run(['setup', '--site', 'main', '--repo', REPO, '--token-stdin'], { stdin: 'wrong-token' });
	assert.equal(bad.code, 1);
	assert.match(bad.stdout, /invalid, revoked or expired/);
});

test('setup: a token that fails a check is kept with its Site, says so and exits 1', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'authFailure', as: 'read-only' };
	const env = freshMachine(w);
	const r = await w.run(['setup', '--site', 'blog', '--repo', REPO, '--token-stdin'], { env, stdin: w.fake.token });
	assert.equal(r.code, 1);
	assert.match(r.stdout, /FAIL  write a blob[^]*missing permission: Contents: Read and write/);
	assert.match(r.stderr, /^artdrop: a check failed for the Site 'blog'\nartdrop: .*stay saved.*artdrop status --site blog/);
	assert.equal(readFileSync(tokenFile(w, 'site-blog', env), 'utf8').trim(), w.fake.token);
	assert.ok(savedConfig(w, env));
});

test('setup: without --token-stdin, the token already found is kept and checked', async (t) => {
	const w = await world(t);
	const file = writeTokenFile(w, 'site-main', w.fake.token);
	const r = await w.run(['setup', '--site', 'main', '--repo', REPO], { env: NO_ENV_TOKEN });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.ok(r.stdout.includes(`token from the file ${file}`), r.stdout);
});

test('setup: a public repository gets the notice that its Links can be found on GitHub', async (t) => {
	const w = await world(t);
	const repo = addRepo(w, false);
	const r = await w.run(['setup', '--site', 'open', '--repo', 'your-org/other-site', '--branch', 'live', '--token-stdin'], { env: NO_ENV_TOKEN, stdin: repo.token });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.match(r.stdout, /read the repository: public/);
	assert.match(r.stderr, /^artdrop: .*'open'.*public repository.*noindex.*Links.*GitHub.*not.*Unlisted/);
});

// What can't be saved: the arguments, what stdin holds, and what is said.
const REFUSED: [name: string, args: string[], stdin: string | undefined, says: RegExp][] = [
	['no option at all, without a terminal to ask in', [], undefined, /--site and --repo.*terminal/],
	['no --repo, without a terminal to ask in', ['--site', 'blog'], undefined, /--repo.*terminal/],
	['no token anywhere, without a terminal to ask in', ['--site', 'blog', '--repo', REPO], undefined, /no GitHub token.*--token-stdin/],
	['a malformed Site name', ['--site', 'My Blog', '--repo', REPO, '--token-stdin'], 'a-token', /'My Blog'.*lowercase/],
	['a repository without its owner', ['--site', 'blog', '--repo', 'your-site', '--token-stdin'], 'a-token', /'your-site'.*owner\/repo/],
	['a repository given as a URL', ['--site', 'blog', '--repo', 'https://github.com/your-name/your-site', '--token-stdin'], 'a-token', /owner\/repo/],
	['an empty branch', ['--site', 'blog', '--repo', REPO, '--branch', '', '--token-stdin'], 'a-token', /--branch/],
	['--token-stdin with nothing on stdin', ['--site', 'blog', '--repo', REPO, '--token-stdin'], ' \n', /stdin.*no token/],
	['--token-stdin with something that is not a token', ['--site', 'blog', '--repo', REPO, '--token-stdin'], 'secret-one\nsecret-two', /stdin.*not a token/],
];
for (const [name, args, stdin, says] of REFUSED) {
	test(`setup: ${name} exits 2, saves nothing and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const env = freshMachine(w);
		const r = await w.run(['setup', ...args], { env, stdin });
		assertNothingSaved(w, r, env);
		assert.match(r.stderr, says);
		assert.doesNotMatch(r.stderr, /secret-/);
	});
}

test('setup: a malformed config is named, exits 2 and stores no token', async (t) => {
	const w = await world(t);
	saveSites({ sites: { 'Not A Name': siteOf(w.fake) } }, w.env);
	const r = await w.run(['setup', '--site', 'blog', '--repo', REPO, '--token-stdin'], { stdin: w.fake.token });
	assert.equal(r.code, 2);
	assert.match(r.stderr, /malformed Publisher config/);
	assert.ok(!existsSync(tokenFile(w, 'site-blog')));
});
