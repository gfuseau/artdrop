// Where the Publisher finds its GitHub token: ARTDROP_GITHUB_TOKEN, else the
// target Site's stored token, else the shared stored token, else `gh auth
// token`. A stored token is in the OS keyring, or in a user-only file where
// there is none. The fake GitHub answers 401 to a token it doesn't know, so a
// publish succeeds only with the right one.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { configFolder, ENV, saveSites } from '../src/config.ts';
import type { FakeRepo } from './fake-github.ts';
import { linkFor, publishedSlug, siteOf, withKeyring, type World, world, writeTokenFile } from './helpers.ts';

// No token variable: only stored tokens and `gh` are left.
const NO_ENV_TOKEN = { [ENV.token]: '' };

// fakeGh: a PATH with a `gh` that prints this token for `gh auth token`.
function fakeGh(w: World, token: string): Record<string, string> {
	const bin = join(w.dir, 'gh-bin');
	mkdirSync(bin);
	writeFileSync(join(bin, 'gh'), `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo '${token}'\n`, { mode: 0o755 });
	return { PATH: bin };
}

// The places a token can be, first looked in first. Each test puts the right
// token in one place and wrong ones in every later place.
const PLACES: [name: string, put: (w: World, token: string) => Record<string, string>][] = [
	['the ARTDROP_GITHUB_TOKEN variable', (_w, token) => ({ ARTDROP_GITHUB_TOKEN: token })],
	["the Site's keyring entry", (w, token) => ({ keyringSite: token })],
	["the Site's token file", (w, token) => (writeTokenFile(w, 'site-main', token), {})],
	['the shared keyring entry', (_w, token) => ({ keyringShared: token })],
	['the shared token file', (w, token) => (writeTokenFile(w, 'shared', token), {})],
	['gh auth token', (w, token) => fakeGh(w, token)],
];

for (const [i, [place]] of PLACES.entries()) {
	const later = PLACES.length - i - 1;
	test(`token: ${place} is used${later ? ', before every later place' : ' when there is no other token'}`, async (t) => {
		const w = await world(t);
		let env: Record<string, string> = { ...NO_ENV_TOKEN };
		for (const [j, [, put]] of PLACES.entries()) if (j >= i) env = { ...env, ...put(w, j === i ? w.fake.token : `wrong-${j}`) };
		const { keyringSite, keyringShared, ...rest } = env;
		const keyring = { ...(keyringSite && { 'site:main': keyringSite }), ...(keyringShared && { shared: keyringShared }) };
		const r = await w.run(['publish', w.makeHtml()], { env: { ...rest, ...withKeyring(w, keyring) } });
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.lastLine, linkFor(publishedSlug(w.fake)!));
	});
}

test('token: without an OS keyring, the token files are used, surrounding whitespace trimmed', async (t) => {
	const w = await world(t);
	writeTokenFile(w, 'site-main', `\n  ${w.fake.token}  \n`);
	writeTokenFile(w, 'shared', 'wrong-token');
	const env = { ...NO_ENV_TOKEN, ARTDROP_TEST_KEYRING: 'unavailable' };
	const r = await w.run(['publish', w.makeHtml()], { env });
	assert.equal(r.code, 0, r.stderr);
});

for (const name of ['site-main', 'shared'] as const) {
	for (const mode of [0o640, 0o604]) {
		test(`token: a ${name} token file of mode ${mode.toString(8)} is refused with a chmod 600 message, and nothing is asked of GitHub`, { skip: process.platform === 'win32' }, async (t) => {
			const w = await world(t);
			const file = writeTokenFile(w, name, w.fake.token, mode);
			const r = await w.run(['publish', w.makeHtml()], { env: { ...NO_ENV_TOKEN, ...fakeGh(w, w.fake.token) } });
			assert.equal(r.code, 1);
			assert.equal(r.stdout, '');
			assert.equal(r.stderr, `artdrop: ${file} can be read by other users: run chmod 600 ${file}\n`);
			assert.deepEqual(w.fake.requests, []);
			assert.equal(statSync(file).mode & 0o777, mode);
		});
	}
}

// addOtherSite: a second Site, 'other', in a private repo with a token of its own.
function addOtherSite(w: World): FakeRepo {
	const repo = w.fake.addRepo({ owner: 'your-org', repo: 'other-site', private: true, token: 'other-token-for-tests' });
	saveSites({ default: 'main', sites: { main: siteOf(w.fake), other: siteOf(repo) } }, w.env);
	return repo;
}

for (const where of ['keyring', 'files'] as const) {
	test(`token: each Site is reached with its own stored token (${where})`, async (t) => {
		const w = await world(t);
		const other = addOtherSite(w);
		const env = { ...NO_ENV_TOKEN };
		if (where === 'keyring') Object.assign(env, withKeyring(w, { 'site:main': w.fake.token, 'site:other': other.token }));
		else {
			writeTokenFile(w, 'site-main', w.fake.token);
			writeTokenFile(w, 'site-other', other.token);
		}
		for (const site of ['main', 'other']) {
			const r = await w.run(['publish', w.makeHtml(), 'poster', '--site', site], { env });
			assert.equal(r.code, 0, r.stderr);
		}
		assert.equal(publishedSlug(w.fake), 'poster');
		assert.equal(publishedSlug(other), 'poster');
	});

	test(`token: one Site's stored token is never used for another (${where})`, async (t) => {
		const w = await world(t);
		addOtherSite(w);
		const env = { ...NO_ENV_TOKEN };
		if (where === 'keyring') Object.assign(env, withKeyring(w, { 'site:main': w.fake.token }));
		else writeTokenFile(w, 'site-main', w.fake.token);
		const r = await w.run(['list', '--site', 'other'], { env });
		assert.equal(r.code, 1);
		assert.match(r.stderr, /no GitHub token for the Site 'other'/);
		assert.deepEqual(w.fake.requests, []);
	});
}

test("token: a Site called 'shared' keeps its own token apart from the shared one", async (t) => {
	const w = await world(t);
	saveSites({ default: 'shared', sites: { shared: siteOf(w.fake), main: siteOf(w.fake) } }, w.env);
	writeTokenFile(w, 'site-shared', w.fake.token);
	assert.equal((await w.run(['list'], { env: NO_ENV_TOKEN })).code, 0);
	assert.equal((await w.run(['list', '--site', 'main'], { env: NO_ENV_TOKEN })).code, 1);
});

test('token: with no token anywhere, publish fails saying where to put one, and commits nothing', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['publish', w.makeHtml()], { env: NO_ENV_TOKEN });
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	// Written out, not read from the config, so a changed name fails here.
	assert.equal(r.stderr, "artdrop: no GitHub token for the Site 'main': set ARTDROP_GITHUB_TOKEN, store one with 'artdrop setup', or log in with gh\n");
	assert.equal(w.fake.head(), before);
	assert.deepEqual(w.fake.requests, []);
});

test('token: an input that is refused fails before gh is run', async (t) => {
	const w = await world(t);
	const ran = join(w.dir, 'gh-ran');
	const env = { ...NO_ENV_TOKEN, ...fakeGh(w, `$(: > '${ran}')`) };
	for (const args of [['publish', 'missing.html'], ['update', 'poster', 'missing.html'], ['publish', '-']]) {
		assert.equal((await w.run(args, { env })).code, 1);
		assert.ok(!existsSync(ran));
	}
});

test('token: one that no request could carry is refused by naming its place, never its value', async (t) => {
	const w = await world(t);
	const file = writeTokenFile(w, 'shared', 'secret-one\nsecret-two\n');
	const r = await w.run(['list'], { env: NO_ENV_TOKEN });
	assert.equal(r.code, 1);
	assert.ok(r.stderr.includes(file), r.stderr);
	assert.doesNotMatch(r.stdout + r.stderr, /secret-/);
	assert.deepEqual(w.fake.requests, []);
});

// brokenKeyring: an OS keyring that is there, but whose entries can't be read.
function brokenKeyring(w: World): Record<string, string> {
	const env = withKeyring(w, {});
	writeFileSync(join(w.dir, 'keyring.json'), 'secret-value, not JSON');
	return env;
}

test('token: a keyring entry that is there but unusable is named, and no other token is used in its place', async (t) => {
	const w = await world(t);
	writeTokenFile(w, 'site-main', w.fake.token);
	writeTokenFile(w, 'shared', w.fake.token);
	const r = await w.run(['publish', w.makeHtml()], { env: { ...NO_ENV_TOKEN, ...brokenKeyring(w), ...fakeGh(w, w.fake.token) } });
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /^artdrop: .*the OS keyring \(artdrop, site:main\)/);
	assert.doesNotMatch(r.stderr, /secret-/);
	assert.deepEqual(w.fake.requests, []);
});

test('token: one that the keyring fails to store is not left in a file instead, and setup says which entry failed', async (t) => {
	const w = await world(t);
	const env = { ...NO_ENV_TOKEN, ...brokenKeyring(w) };
	const r = await w.run(['setup', '--site', 'main', '--repo', 'your-name/your-site', '--token-stdin'], { env, stdin: w.fake.token });
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /^artdrop: .*the OS keyring \(artdrop, site:main\)/);
	assert.ok(!r.stderr.includes(w.fake.token));
	assert.ok(!existsSync(join(configFolder(w.env), 'credentials')));
	assert.equal(readFileSync(join(w.dir, 'keyring.json'), 'utf8'), 'secret-value, not JSON');
});

test('config: a malformed ARTDROP_TEST_KEYRING is named, exits 2 and asks GitHub nothing', async (t) => {
	const w = await world(t);
	const r = await w.run(['list'], { env: { ...NO_ENV_TOKEN, ARTDROP_TEST_KEYRING: 'maybe' } });
	assert.equal(r.code, 2);
	assert.equal(r.stderr, "artdrop: ARTDROP_TEST_KEYRING must be unavailable or file:<path>, not 'maybe'\n");
	assert.deepEqual(w.fake.requests, []);
});
