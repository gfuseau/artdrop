// The command line itself: usage errors and the output contract.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkFor, runCli, world } from './helpers.ts';

for (const args of [[], ['publish'], ['publish', 'a.html', 'b', 'c'], ['--all']]) {
	test(`usage: '${['artdrop', ...args].join(' ')}' prints the usage on stderr, exits 2 and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const r = await w.run(args);
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /^artdrop: .*usage: artdrop .*publish <file\|dir\|-> \[name\]/ms);
		assert.deepEqual(w.fake.requests, []);
	});
}

test('usage: an unknown command is named, with the usage, and exits 2', async (t) => {
	const w = await world(t);
	const r = await w.run(['frobnicate']);
	assert.equal(r.code, 2);
	assert.match(r.stderr, /unknown command: frobnicate/);
	assert.match(r.stderr, /usage: artdrop /);
	assert.deepEqual(w.fake.requests, []);
});

// Names every JavaScript object answers to.
for (const name of ['constructor', 'toString', '__proto__']) {
	test(`usage: '${name}' is an unknown command like any other, and exits 2`, async (t) => {
		const w = await world(t);
		const r = await w.run([name]);
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.ok(r.stderr.startsWith(`artdrop: unknown command: ${name}\nartdrop: usage: artdrop `), r.stderr);
		assert.deepEqual(w.fake.requests, []);
	});
}

// The names are written out, not read from ENV, so a changed name fails here.
for (const [name, value, message] of [
	['ARTDROP_POLL_SECS', 'soon', "must be a number >= 0, not 'soon'"],
	['ARTDROP_RUN_FIND_POLLS', '-1', "must be a number >= 0, not '-1'"],
	['ARTDROP_RUN_WAIT_POLLS', 'many', "must be a number >= 0, not 'many'"],
	['ARTDROP_TEST_GET_FAULT', 'explode', "must be fail:<n> or hang:<n>, not 'explode'"],
] as const) {
	test(`config: a malformed ${name} is named, exits 2 and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const r = await w.run(['publish', w.makeHtml()], { env: { [name]: value } });
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.equal(r.stderr, `artdrop: ${name} ${message}\n`);
		assert.deepEqual(w.fake.requests, []);
	});
}

test('config: ARTDROP_GITHUB_TOKEN, ARTDROP_GITHUB_API_URL and ARTDROP_TEST_SLUGS decide the token, the GitHub asked and the random Link', async (t) => {
	const w = await world(t);
	const env = {
		PATH: w.env.PATH!,
		HOME: w.home,
		ARTDROP_GITHUB_TOKEN: w.fake.token,
		ARTDROP_GITHUB_API_URL: w.fake.url,
		ARTDROP_TEST_SLUGS: 'k3m9x2vp',
		ARTDROP_POLL_SECS: '0',
	};
	const r = await runCli(['publish', w.makeHtml()], w.cwd, env);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('k3m9x2vp'));
});

test("unknown Artifact: the CLI points at 'artdrop list' and exits 1", async (t) => {
	const w = await world(t);
	const r = await w.run(['delete', 'nope']);
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /^artdrop: no Artifact 'nope': see 'artdrop list'$/m);
});

for (const command of ['publish', 'update', 'get', 'delete', 'list', 'status', 'setup', 'skill install', undefined]) {
	test(`token: ${command ?? 'artdrop'} refuses a token as an option, exits 2 and never repeats it`, async (t) => {
		const w = await world(t);
		const options = [['--token', 'secret-value'], ['--token=secret-value'], ['--github-token=secret-value'], ['--token-stdin=secret-value'], ['--shared-token=secret-value']];
		for (const r of await Promise.all(options.map((option) => w.run([...(command ? command.split(' ') : []), ...option])))) {
			assert.equal(r.code, 2);
			assert.equal(r.stdout, '');
			assert.match(r.stderr, /^artdrop: a token is never taken as an option.*--token-stdin/);
			assert.doesNotMatch(r.stderr, /secret-value/);
		}
		assert.deepEqual(w.fake.requests, []);
	});
}
