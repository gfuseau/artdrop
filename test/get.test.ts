// `artdrop get <slug> <dir>`, driven as a black box against the fake GitHub.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENV } from '../src/config.ts';
import { CLI, SITE, PHOTO, SMOKE_UNKNOWN_NAME, world, type World } from './helpers.ts';

const DEEP = Buffer.from('deep\r\n\x00\xff');

// An Artifact with nested files and odd bytes, landed on main.
function seedNested(w: World, slug = 'car-sale'): void {
	const base = `${SITE.artifactFolder}/${slug}`;
	w.fake.commitFiles(`publish: ${slug}`, {
		[`${base}/index.html`]: '<title>nested</title>\r\n',
		[`${base}/img/photo.png`]: PHOTO,
		[`${base}/img/deep/note.txt`]: DEEP,
	});
}

function assertNested(dir: string): void {
	assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), '<title>nested</title>\r\n');
	assert.deepEqual(readFileSync(join(dir, 'img', 'photo.png')), PHOTO);
	assert.deepEqual(readFileSync(join(dir, 'img', 'deep', 'note.txt')), DEEP);
}

test('get: copies the whole tree, nested files preserved byte for byte, and prints the absolute folder last', async (t) => {
	const w = await world(t);
	seedNested(w);
	const out = join(w.dir, 'out');
	const r = await w.run(['get', 'car-sale', out]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, out);
	assertNested(out);
});

test('get: a relative folder resolves against where the CLI was run, and is printed absolute', async (t) => {
	const w = await world(t);
	seedNested(w);
	const r = await w.run(['get', 'car-sale', 'out']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, join(w.cwd, 'out'));
	assertNested(join(w.cwd, 'out'));
});

test('get: the printed path is normalised (trailing slash, ., ..)', async (t) => {
	const w = await world(t);
	seedNested(w);
	mkdirSync(join(w.dir, 'x'));
	const r = await w.run(['get', 'car-sale', `${w.dir}/x/../out/./`]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, join(w.dir, 'out'));
	assertNested(join(w.dir, 'out'));
});

test('get: only that Artifact is copied, never a sibling', async (t) => {
	const w = await world(t);
	seedNested(w);
	w.fake.seedArtifact('ci-probe-123');
	const out = join(w.dir, 'out');
	assert.equal((await w.run(['get', 'car-sale', out])).code, 0);
	assert.deepEqual(readdirSync(out).sort(), ['img', 'index.html']);
});

test('get: reads main as it is now: an Artifact another machine just published is found', async (t) => {
	const w = await world(t);
	seedNested(w);
	w.fake.commitFiles('update: car-sale', { [`${SITE.artifactFolder}/car-sale/index.html`]: '<title>newer</title>\n' });
	const r = await w.run(['get', 'car-sale', join(w.dir, 'out')]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(readFileSync(join(w.dir, 'out', 'index.html'), 'utf8'), '<title>newer</title>\n');
});

test('get: an existing empty folder is accepted, and a missing parent is created too', async (t) => {
	const w = await world(t);
	seedNested(w);
	mkdirSync(join(w.dir, 'empty'));
	assert.equal((await w.run(['get', 'car-sale', join(w.dir, 'empty')])).code, 0);
	assertNested(join(w.dir, 'empty'));
	const deep = join(w.dir, 'a', 'b', 'out');
	assert.equal((await w.run(['get', 'car-sale', deep])).code, 0);
	assertNested(deep);
});

test('get: a symlink to an empty folder is accepted and filled', async (t) => {
	const w = await world(t);
	seedNested(w);
	mkdirSync(join(w.dir, 'real'));
	symlinkSync(join(w.dir, 'real'), join(w.dir, 'link'));
	const r = await w.run(['get', 'car-sale', join(w.dir, 'link')]);
	assert.equal(r.code, 0, r.stderr);
	assertNested(join(w.dir, 'real'));
});

test('get: an unknown slug is refused, says so, creates nothing', async (t) => {
	const w = await world(t);
	seedNested(w);
	const out = join(w.dir, 'out');
	const r = await w.run(['get', 'nope', out]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /no Artifact 'nope'/);
	assert.equal(existsSync(out), false);
});

test('get: names that are not Artifacts are refused: Site files, _ and . names, malformed, the smoke 404 name', async (t) => {
	const w = await world(t);
	seedNested(w);
	const out = join(w.dir, 'out');
	for (const name of ['index', '404', 'robots', '_headers', '.hidden', 'Bad_Name', SMOKE_UNKNOWN_NAME]) {
		const r = await w.run(['get', name, out]);
		assert.equal(r.code, 1, name);
		assert.match(r.stderr, /^artdrop: /, name);
		assert.match(r.stderr, /reserved|not a valid name/, name);
		assert.equal(existsSync(out), false, name);
	}
});

test('get: a non-empty folder is refused and left untouched', async (t) => {
	const w = await world(t);
	seedNested(w);
	const out = join(w.dir, 'out');
	mkdirSync(out);
	writeFileSync(join(out, 'mine.txt'), 'mine');
	const r = await w.run(['get', 'car-sale', out]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, new RegExp(`${out} is not empty`));
	assert.deepEqual(readdirSync(out), ['mine.txt']);
});

test('get: a file, or a symlink to a file, is refused as a file and left untouched', async (t) => {
	const w = await world(t);
	seedNested(w);
	const f = join(w.dir, 'f');
	writeFileSync(f, 'mine');
	symlinkSync(f, join(w.dir, 'link'));
	for (const target of [f, join(w.dir, 'link')]) {
		const r = await w.run(['get', 'car-sale', target]);
		assert.equal(r.code, 1);
		assert.match(r.stderr, /is a file/);
		assert.doesNotMatch(r.stderr, /not empty/);
		assert.equal(readFileSync(f, 'utf8'), 'mine');
	}
});

test('get: a parent that is a file is refused', async (t) => {
	const w = await world(t);
	seedNested(w);
	const f = join(w.dir, 'f');
	writeFileSync(f, 'mine');
	const r = await w.run(['get', 'car-sale', join(f, 'out')]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, new RegExp(`${f} is a file`));
	assert.equal(readFileSync(f, 'utf8'), 'mine');
});

test('get: a dangling symlink is refused with a clear message, nothing created', async (t) => {
	const w = await world(t);
	seedNested(w);
	symlinkSync(join(w.dir, 'nowhere'), join(w.dir, 'link'));
	const r = await w.run(['get', 'car-sale', join(w.dir, 'link')]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /symlink that leads nowhere/);
	assert.equal(existsSync(join(w.dir, 'nowhere')), false);
});

test("get: an unreadable folder is an error, not 'empty', and left untouched", { skip: process.getuid?.() === 0 && 'root can read anything' }, async (t) => {
	const w = await world(t);
	seedNested(w);
	const out = join(w.dir, 'out');
	mkdirSync(out);
	chmodSync(out, 0o100);
	let r;
	try {
		r = await w.run(['get', 'car-sale', out]);
	} finally {
		chmodSync(out, 0o755);
	}
	assert.equal(r.code, 1);
	assert.match(r.stderr, new RegExp(`can't read ${out}`));
	assert.deepEqual(readdirSync(out), []);
});

test('get: no commit, no branch move, no deploy: only reads reach GitHub', async (t) => {
	const w = await world(t);
	seedNested(w);
	const before = w.fake.head();
	const runs = w.fake.runs.length;
	const first = w.fake.requests.length;
	assert.equal((await w.run(['get', 'car-sale', join(w.dir, 'out')])).code, 0);
	assert.equal(w.fake.head(), before);
	assert.equal(w.fake.runs.length, runs);
	const mine = w.fake.requests.slice(first);
	assert.ok(mine.length > 0);
	assert.ok(mine.every((q) => q.method === 'GET' && !q.path.includes('/actions/')), JSON.stringify(mine));
});

test('get: wrong number of arguments prints usage', async (t) => {
	const w = await world(t);
	const r = await w.run(['get', 'car-sale']);
	assert.equal(r.code, 2);
	assert.match(r.stderr, /usage: artdrop get <slug> <dir>/);
});

test('get: a file whose path leads out of the folder is refused, and nothing is written', async (t) => {
	const w = await world(t);
	seedNested(w);
	w.fake.commitFiles('by hand', { [`${SITE.artifactFolder}/car-sale/../escaped.txt`]: 'out' });
	const r = await w.run(['get', 'car-sale', join(w.dir, 'out')]);
	assert.equal(r.code, 1, r.stderr);
	assert.match(r.stderr, /\.\.\/escaped\.txt leads out of/);
	assert.equal(existsSync(join(w.dir, 'escaped.txt')), false);
	assert.equal(existsSync(join(w.dir, 'out')), false);
});

// --- A failed or interrupted copy leaves nothing ---------------------------------

test('get: a forced filesystem failure leaves no temp files and no half-copied folder (new and empty targets)', async (t) => {
	const w = await world(t);
	seedNested(w);
	const tmp = join(w.dir, 'tmpd');
	const empty = join(w.dir, 'empty');
	mkdirSync(tmp);
	mkdirSync(empty);
	const env = { TMPDIR: tmp, [ENV.getFault]: 'fail:1' };
	for (const target of [empty, join(w.dir, 'new'), join(w.dir, 'a', 'b', 'new')]) {
		const r = await w.run(['get', 'car-sale', target], { env });
		assert.equal(r.code, 1, target);
		assert.match(r.stderr, /could not write/);
		assert.deepEqual(readdirSync(tmp), []);
	}
	assert.deepEqual(readdirSync(empty), []);
	assert.equal(existsSync(join(w.dir, 'new')), false);
	assert.equal(existsSync(join(w.dir, 'a')), false);
});

test('get: a TERM while copying leaves no temp files and no half-copied folder', async (t) => {
	const w = await world(t);
	seedNested(w);
	const tmp = join(w.dir, 'tmpd');
	mkdirSync(tmp);
	const out = join(w.dir, 'a', 'out');
	const child = spawn(process.execPath, [CLI, 'get', 'car-sale', out], {
		cwd: w.cwd,
		env: { ...w.env, TMPDIR: tmp, [ENV.getFault]: 'hang:1' },
		stdio: 'ignore',
	});
	const closed = new Promise<number | null>((resolve) => child.on('close', (code) => resolve(code)));
	// Wait until the copy is under way (one file written), then interrupt it.
	for (let i = 0; i < 200 && !(existsSync(out) && readdirSync(out).length > 0); i++) await new Promise((r) => setTimeout(r, 50));
	assert.ok(existsSync(out) && readdirSync(out).length > 0, 'the copy never started');
	child.kill('SIGTERM');
	assert.equal(await closed, 143);
	assert.equal(existsSync(join(w.dir, 'a')), false);
	assert.deepEqual(readdirSync(tmp), []);
});
