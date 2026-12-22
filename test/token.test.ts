// Where the Publisher finds its GitHub token: ARTDROP_GITHUB_TOKEN, else
// ~/.config/artdrop/token (user-only, trimmed), else `gh auth token`. The fake
// GitHub answers 401 to any other token, so a publish succeeds only with the
// right one.

import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENV, TOKEN_FILE } from '../src/config.ts';
import { linkFor, publishedSlug, type World, world } from './helpers.ts';

function writeTokenFile(w: World, content: string, mode = 0o600): string {
	const file = join(w.home, TOKEN_FILE);
	mkdirSync(join(file, '..'), { recursive: true });
	writeFileSync(file, content);
	chmodSync(file, mode);
	return file;
}

// fakeGh: a `gh` on PATH that prints this token for `gh auth token`.
function fakeGh(w: World, token: string): string {
	const bin = join(w.dir, 'gh-bin');
	mkdirSync(bin);
	writeFileSync(join(bin, 'gh'), `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo '${token}'\n`, { mode: 0o755 });
	return bin;
}

test('token: read from ~/.config/artdrop/token, surrounding whitespace trimmed, when the env var is unset', async (t) => {
	const w = await world(t);
	writeTokenFile(w, `\n  ${w.fake.token}  \n`);
	const r = await w.run(['publish', w.makeHtml()], { env: { [ENV.token]: '' } });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor(publishedSlug(w.fake)!));
});

test('token: the env var wins over the token file and gh', async (t) => {
	const w = await world(t);
	writeTokenFile(w, 'wrong-token');
	const r = await w.run(['publish', w.makeHtml()], { env: { PATH: fakeGh(w, 'wrong-too') } });
	assert.equal(r.code, 0, r.stderr);
});

test('token: a token file other users can read is refused, naming it, and nothing is asked of GitHub', async (t) => {
	const w = await world(t);
	const file = writeTokenFile(w, w.fake.token, 0o644);
	const r = await w.run(['publish', w.makeHtml()], { env: { [ENV.token]: '' } });
	assert.equal(r.code, 1);
	assert.ok(r.stderr.includes(file), r.stderr);
	assert.match(r.stderr, /chmod 600/);
	assert.deepEqual(w.fake.requests, []);
});

test('token: falls back to gh auth token when there is neither env var nor file', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', w.makeHtml()], { env: { [ENV.token]: '', PATH: fakeGh(w, w.fake.token) } });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor(publishedSlug(w.fake)!));
});

test('token: with no token anywhere, publish fails saying where to put one, and commits nothing', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['publish', w.makeHtml()], { env: { [ENV.token]: '' } });
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	// Written out, not read from the config, so a changed name fails here.
	assert.equal(r.stderr, 'artdrop: no GitHub token: set ARTDROP_GITHUB_TOKEN, put one in ~/.config/artdrop/token (mode 600), or log in with gh\n');
	assert.equal(w.fake.head(), before);
	assert.deepEqual(w.fake.requests, []);
});
