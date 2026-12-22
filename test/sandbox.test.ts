// `pnpm run sandbox`: the CLI tried by hand, against the fake GitHub.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { linkFor, runProcess, type World, world } from './helpers.ts';

const SANDBOX = join(import.meta.dirname, '..', 'scripts', 'sandbox.ts');
// The sandbox runs /bin/sh.
const posixOnly = { skip: process.platform === 'win32' };

// sandbox: runs it, then checks that it left nothing behind and that the Site
// of the machine it runs on (the world's) was asked nothing.
async function sandbox(w: World, args: string[], { stdin, env = {} }: { stdin?: string; env?: Record<string, string> } = {}) {
	const r = await runProcess(process.execPath, [SANDBOX, ...args], w.cwd, { ...w.env, TMPDIR: tmp(w), ...env }, stdin);
	assertLeftNothing(w);
	return r;
}

function tmp(w: World): string {
	const dir = join(w.dir, 'tmp');
	mkdirSync(dir, { recursive: true });
	return dir;
}

function assertLeftNothing(w: World): void {
	assert.deepEqual(readdirSync(tmp(w)), []);
	assert.deepEqual(w.fake.requests, []);
}

test('sandbox: a command runs against the fake GitHub, never the Site of the machine it runs on', posixOnly, async (t) => {
	const w = await world(t);
	const r = await sandbox(w, ['publish', w.makeHtml(), 'poster']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('poster'));
});

test("sandbox: a command's exit code is the sandbox's, a signal's included", posixOnly, async (t) => {
	const w = await world(t);
	assert.equal((await sandbox(w, ['list', '--site', 'nope'])).code, 2);
	assert.equal((await sandbox(w, [], { stdin: 'kill -TERM $$\n' })).code, 143);
});

test('sandbox: without a command it is a shell, whose artdrop commands share one Site', posixOnly, async (t) => {
	const w = await world(t);
	const r = await sandbox(w, [], { stdin: `artdrop publish '${w.makeHtml()}' poster\nartdrop list\n` });
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.lastLine, /^poster · Test page · /);
});

test("sandbox: this machine's own gh is never asked for a token", posixOnly, async (t) => {
	const w = await world(t);
	const r = await sandbox(w, [], { stdin: 'ARTDROP_GITHUB_TOKEN= artdrop status\n', env: { PATH: '/usr/bin:/bin' } });
	assert.equal(r.code, 1, r.stderr);
	assert.match(r.stdout, /no GitHub token/);
	assert.match((await sandbox(w, [], { stdin: 'command -v gh\n', env: { PATH: '/usr/bin:/bin' } })).lastLine, /artdrop-test-.*\/gh$/);
});

test('sandbox: one that cannot start its command, or is told to stop, leaves nothing behind', posixOnly, async (t) => {
	const w = await world(t);
	assert.notEqual((await sandbox(w, ['list'], { env: { INIT_CWD: join(w.dir, 'missing') } })).code, 0);

	const started = join(w.dir, 'started');
	const child = spawn(process.execPath, [SANDBOX], { cwd: w.cwd, env: { ...w.env, PATH: '/usr/bin:/bin', TMPDIR: tmp(w) }, stdio: ['pipe', 'ignore', 'ignore'] });
	t.after(() => child.kill('SIGKILL'));
	child.stdin.write(`touch '${started}'\n`);
	while (!existsSync(started)) await new Promise((resolve) => setTimeout(resolve, 20));
	child.kill('SIGTERM');
	await once(child, 'close');
	assertLeftNothing(w);
});
