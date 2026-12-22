// `pnpm run sandbox`: the CLI tried by hand, against the fake GitHub.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { linkFor, runProcess, world } from './helpers.ts';

const SANDBOX = join(import.meta.dirname, '..', 'scripts', 'sandbox.ts');

test('sandbox: a command runs against the fake GitHub, never the Site of the machine it runs on', async (t) => {
	const w = await world(t);
	const r = await runProcess(process.execPath, [SANDBOX, 'publish', w.makeHtml(), 'poster'], w.cwd, w.env);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('poster'));
	assert.deepEqual(w.fake.requests, []);
});

test("sandbox: a command's exit code is the sandbox's", async (t) => {
	const w = await world(t);
	const r = await runProcess(process.execPath, [SANDBOX, 'list', '--site', 'nope'], w.cwd, w.env);
	assert.equal(r.code, 2, r.stderr);
});

test('sandbox: without a command it is a shell, whose artdrop commands share one Site', async (t) => {
	const w = await world(t);
	const script = `artdrop publish '${w.makeHtml()}' poster\nartdrop list\n`;
	const r = await runProcess(process.execPath, [SANDBOX], w.cwd, w.env, script);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.lastLine, /^poster · Test page · /);
	assert.deepEqual(w.fake.requests, []);
});
