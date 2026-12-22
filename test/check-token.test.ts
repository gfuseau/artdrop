// `pnpm run check-token` (src/check-token.ts): proves the token can do
// everything the Publisher needs, without publishing anything.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENV } from '../src/config.ts';
import { type CliResult, SITE, type World, runScript, world } from './helpers.ts';

const SCRIPT = new URL('../src/check-token.ts', import.meta.url).pathname;

function check(w: World, env: Record<string, string> = {}): Promise<CliResult> {
	return runScript(SCRIPT, [], w.cwd, { ...w.env, ...env });
}

test('check-token: a good token passes every step, says where it came from, and moves nothing', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await check(w);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stdout, new RegExp(`from the ${ENV.token} environment variable`));
	for (const step of ['read ', 'site.config.json', `list runs of the deploy workflow ${SITE.deployWorkflow}`, 'unreferenced blob']) assert.ok(r.stdout.includes(step), r.stdout);
	assert.equal(w.fake.head(), before);
	assert.ok(w.fake.requests.every((q) => q.path !== '/repos/gfuseau/artifacts/git/refs/heads/main' || q.method === 'GET'));
});

test('check-token: no token anywhere says where to put one and asks GitHub nothing', async (t) => {
	const w = await world(t);
	const r = await check(w, { [ENV.token]: '' });
	assert.equal(r.code, 1);
	assert.match(r.stderr, /FAIL GitHub token found/);
	assert.match(r.stderr, new RegExp(`set ${ENV.token}`));
	assert.deepEqual(w.fake.requests, []);
});

test('check-token: an invalid or expired token is named as such', async (t) => {
	const w = await world(t);
	const r = await check(w, { [ENV.token]: 'revoked' });
	assert.equal(r.code, 1);
	assert.match(r.stderr, /FAIL read /);
	assert.match(r.stderr, /invalid, revoked or expired/);
});

test('check-token: a token without Actions read names Actions: Read', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'noActions' };
	const r = await check(w);
	assert.equal(r.code, 1);
	assert.match(r.stderr, new RegExp(`FAIL list runs of the deploy workflow ${SITE.deployWorkflow.replace('.', '\\.')}`));
	assert.match(r.stderr, /missing permission: Actions: Read/);
});

test('check-token: a read-only token fails the write step naming Contents: Read and write, and moves nothing', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'authFailure', as: 'read-only' };
	const before = w.fake.head();
	const r = await check(w);
	assert.equal(r.code, 1);
	assert.match(r.stdout, /ok   list runs/);
	assert.match(r.stderr, /FAIL write an unreferenced blob/);
	assert.match(r.stderr, /missing permission: Contents: Read and write/);
	assert.equal(w.fake.head(), before);
});
