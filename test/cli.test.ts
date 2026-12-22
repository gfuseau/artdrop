// The command line itself: usage errors and the output contract.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENV } from '../src/config.ts';
import { world } from './helpers.ts';

for (const args of [[], ['publish'], ['publish', 'a.html', 'b', 'c'], ['--all']]) {
	test(`usage: '${['artifact', ...args].join(' ')}' prints the usage on stderr, exits 2 and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const r = await w.run(args);
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /^artifact: .*usage: artifact .*publish <file\|dir> \[name\]/ms);
		assert.deepEqual(w.fake.requests, []);
	});
}

test('usage: an unknown command is named, with the usage, and exits 2', async (t) => {
	const w = await world(t);
	const r = await w.run(['frobnicate']);
	assert.equal(r.code, 2);
	assert.match(r.stderr, /unknown command: frobnicate/);
	assert.match(r.stderr, /usage: artifact /);
	assert.deepEqual(w.fake.requests, []);
});

test('config: a malformed Publisher environment variable is named, exits 2 and asks GitHub nothing', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', w.makeHtml()], { env: { [ENV.pollSecs]: 'soon' } });
	assert.equal(r.code, 2);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, new RegExp(`^artifact: ${ENV.pollSecs} must be a number >= 0, not 'soon'$`, 'm'));
	assert.deepEqual(w.fake.requests, []);
});

test("unknown Artifact: the CLI points at 'artifact list' and exits 1", async (t) => {
	const w = await world(t);
	const r = await w.run(['delete', 'nope']);
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /^artifact: no Artifact 'nope': see 'artifact list'$/m);
});
