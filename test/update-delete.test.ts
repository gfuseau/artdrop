// `artdrop update <slug> <file|dir>` and `artdrop delete <slug>`, driven as a
// black box against the fake GitHub.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitBlobId, MANIFEST_FILE } from './fake-github.ts';
import { MAX_FILE_BYTES, PHOTO, SITE, goodPage, linkFor, makeFileOf, smokeUnknownName, world, type World } from './helpers.ts';

const dirOf = (slug: string) => `${SITE.artifactFolder}/${slug}`;

// An Artifact with a folder of files, landed on main.
function seedFolder(w: World, slug: string): void {
	w.fake.changeArtifact('publish', slug, { 'index.html': '<title>old</title>\n', 'old-only.txt': 'old\n', 'img/old.png': 'old\n' });
}

// nothingCommitted: main is where it was.
function assertNothingCommitted(w: World, before: string): void {
	assert.equal(w.fake.head(), before);
}

// blobRequests: every file downloaded from GitHub or uploaded to it.
const blobRequests = (w: World) => w.fake.requests.filter((q) => q.path.includes('/git/blobs'));

const BAD_NAMES = ['index.html', '404.html', 'robots.txt', '_headers', '_hidden', '.git', 'Car-Sale', '../x', ''];

// --- update ----------------------------------------------------------------

test("update: a file replaces the Artifact's content and the same Link is printed last", async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const html = w.makeHtml('new.html', 'New title');
	const r = await w.run(['update', 'car-sale', html]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('car-sale'));
	assert.deepEqual(w.fake.readFile(`${dirOf('car-sale')}/index.html`), readFileSync(html));
});

test('update: a folder replaces the whole folder, files only in the old version are gone, in one commit', async (t) => {
	const w = await world(t);
	seedFolder(w, 'car-sale');
	const r = await w.run(['update', 'car-sale', w.makeFolder()]);
	assert.equal(r.code, 0, r.stderr);
	const head = w.fake.head();
	assert.deepEqual(w.fake.readFile(`${dirOf('car-sale')}/img/photo.png`), PHOTO);
	assert.equal(w.fake.readFile(`${dirOf('car-sale')}/old-only.txt`), undefined);
	assert.equal(w.fake.readFile(`${dirOf('car-sale')}/img/old.png`), undefined);
	// the removals are part of that one commit
	assert.ok(w.fake.changedPaths(head).includes(`${dirOf('car-sale')}/old-only.txt`));
	assert.ok(w.fake.changedPaths(head).includes(`${dirOf('car-sale')}/img/old.png`));
});

test('update: a file after a folder leaves only index.html', async (t) => {
	const w = await world(t);
	seedFolder(w, 'car-sale');
	const r = await w.run(['update', 'car-sale', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	const files = [...w.fake.changedPaths(w.fake.head())];
	assert.deepEqual(files, [MANIFEST_FILE, `${dirOf('car-sale')}/img/old.png`, `${dirOf('car-sale')}/index.html`, `${dirOf('car-sale')}/old-only.txt`]);
	assert.ok(w.fake.readFile(`${dirOf('car-sale')}/index.html`));
	assert.equal(w.fake.readFile(`${dirOf('car-sale')}/old-only.txt`), undefined);
});

test("update: exactly one commit, 'update: <slug>', touching only that Artifact and the manifest", async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.seedArtifact('other');
	const before = w.fake.head();
	const r = await w.run(['update', 'car-sale', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	const head = w.fake.commit(w.fake.head());
	assert.deepEqual(head.parents, [before]);
	assert.equal(head.message, 'update: car-sale');
	assert.deepEqual(w.fake.changedPaths(head.sha), [MANIFEST_FILE, `${dirOf('car-sale')}/index.html`]);
});

test('update: an unknown slug fails, says so, creates nothing', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['update', 'nope', w.makeHtml()]);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /nope/);
	assert.match(r.stderr, /no Artifact/);
	assertNothingCommitted(w, before);
});

test('update: names that are not Artifacts are refused: Site files, _ and . names, malformed, the smoke 404 name', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	for (const name of [...BAD_NAMES, smokeUnknownName()]) {
		const r = await w.run(['update', ...(name.startsWith('-') ? ['--'] : []), name, w.makeHtml()]);
		assert.notEqual(r.code, 0, `'${name}' should be refused`);
		assertNothingCommitted(w, before);
	}
});

test('update: input is checked like publish: no index.html, oversize file, missing path, symlink', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const before = w.fake.head();
	const empty = join(w.dir, 'empty');
	mkdirSync(empty);
	let r = await w.run(['update', 'car-sale', empty]);
	assert.notEqual(r.code, 0);
	assert.match(r.stderr, /index\.html/);
	const big = w.makeFolder('bigdir');
	makeFileOf(join(big, 'big.bin'), MAX_FILE_BYTES + 1024);
	r = await w.run(['update', 'car-sale', big]);
	assert.notEqual(r.code, 0);
	assert.match(r.stderr, /big\.bin/);
	r = await w.run(['update', 'car-sale', join(w.dir, 'missing')]);
	assert.notEqual(r.code, 0);
	const linked = w.makeFolder('linked');
	symlinkSync(join(w.dir, 'page.html'), join(linked, 'sneaky.html'));
	r = await w.run(['update', 'car-sale', linked]);
	assert.notEqual(r.code, 0);
	assert.match(r.stderr, /symlink.*sneaky\.html/);
	assertNothingCommitted(w, before);
	assert.equal(w.fake.readFile(`${dirOf('car-sale')}/index.html`)?.toString(), '<title>seed</title>\n');
});

test('update: a file exactly at the size limit is accepted', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const folder = w.makeFolder('exact');
	makeFileOf(join(folder, 'exact.bin'), MAX_FILE_BYTES);
	const r = await w.run(['update', 'car-sale', folder]);
	assert.equal(r.code, 0, r.stderr);
});

test('update: warns without blocking, like publish, when index.html has no <title>', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const page = join(w.dir, 'nt.html');
	writeFileSync(page, '<p>no title</p>\n');
	const r = await w.run(['update', 'car-sale', page]);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /no <title>/);
});

test('update: a page that passes every check is silent', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const page = join(w.dir, 'good.html');
	writeFileSync(page, goodPage(linkFor('car-sale')));
	const r = await w.run(['update', 'car-sale', page]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
});

test('update: a failed deploy exits non-zero, nothing on stdout, and names the Link and the safe retry', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.deployMode = 'failure';
	const r = await w.run(['update', 'car-sale', w.makeHtml()]);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /deploy run/);
	assert.ok(r.stderr.includes(`not confirmed live: ${linkFor('car-sale')}`), r.stderr);
	assert.ok(r.stderr.includes("Don't run update again"), r.stderr);
	assert.ok(r.stderr.includes(`re-run the newest ${SITE.deployWorkflow} run on main`), r.stderr);
});

test('update: a push from another machine meanwhile is built on, not lost', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.changeMode = { kind: 'lostRace', times: 1 };
	const r = await w.run(['update', 'car-sale', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('car-sale'));
	const commits = [w.fake.commit(w.fake.head()), w.fake.commit(w.fake.commit(w.fake.head()).parents[0]!)];
	assert.deepEqual(commits.map((c) => c.message), ['update: car-sale', 'another machine']);
});

test('update: another machine changing the same Artifact meanwhile fails clearly, nothing is committed', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale', '<title>old</title>\n');
	const theirs = '<title>other machine</title>\n';
	w.fake.changeMode = { kind: 'conflictingChange', name: 'car-sale', html: theirs };
	const r = await w.run(['update', 'car-sale', w.makeHtml()]);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /car-sale/);
	assert.match(r.stderr, /another machine/);
	assert.match(r.stderr, /nothing was updated/);
	// the other machine's commit is main's head, untouched
	assert.equal(w.fake.commit(w.fake.head()).message, 'update: car-sale');
	assert.equal(w.fake.readFile(`${dirOf('car-sale')}/index.html`)?.toString(), theirs);
});

test('update: a bad number of arguments prints usage and commits nothing', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['update', 'car-sale']);
	assert.equal(r.code, 2);
	assert.match(r.stderr, /usage: artdrop update <slug> <file\|dir>/);
	assert.equal(w.fake.requests.length, 0);
	assertNothingCommitted(w, before);
});

test("update: identical content succeeds, says nothing changed, commits and waits for nothing", async (t) => {
	const w = await world(t);
	const html = w.makeHtml('same.html');
	w.fake.seedArtifact('car-sale', readFileSync(html, 'utf8'));
	const before = w.fake.head();
	const runs = w.fake.runs.length;
	const r = await w.run(['update', 'car-sale', html]);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /nothing changed/);
	assert.equal(r.lastLine, linkFor('car-sale'));
	assertNothingCommitted(w, before);
	assert.equal(w.fake.runs.length, runs);
	assert.ok(!w.fake.requests.some((q) => q.path.includes('/actions/')), 'no deploy run looked at');
	assert.ok(!w.fake.requests.some((q) => q.method === 'PATCH' || q.method === 'POST'), 'nothing written');
});

test('update: identical folder content (nested Media included) is also nothing changed', async (t) => {
	const w = await world(t);
	const folder = w.makeFolder();
	w.fake.commitFiles('publish: car-sale', {
		[`${dirOf('car-sale')}/index.html`]: readFileSync(join(folder, 'index.html')),
		[`${dirOf('car-sale')}/img/photo.png`]: PHOTO,
	});
	const before = w.fake.head();
	const runs = w.fake.runs.length;
	const r = await w.run(['update', 'car-sale', folder]);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /nothing changed/);
	assertNothingCommitted(w, before);
	assert.equal(w.fake.runs.length, runs, 'nothing deployed');
	assert.deepEqual(blobRequests(w), [], 'nothing downloaded or uploaded');
});

test('update: a changed page uploads only what changed; the same Media keep their bytes, deleted files are gone', async (t) => {
	const w = await world(t);
	const folder = w.makeFolder();
	writeFileSync(join(folder, 'new.txt'), 'new\n');
	const video = Buffer.from('video\r\n\x00\xff', 'latin1');
	writeFileSync(join(folder, 'img', 'video.mp4'), video);
	w.fake.changeArtifact('publish', 'car-sale', {
		'index.html': '<title>old</title>\n',
		'old-only.txt': 'old\n',
		'img/photo.png': PHOTO,
		'img/video.mp4': video,
	});
	const r = await w.run(['update', 'car-sale', folder]);
	assert.equal(r.code, 0, r.stderr);
	const requests = blobRequests(w);
	assert.ok(requests.every((q) => q.method === 'POST'), 'nothing downloaded');
	const uploaded = [readFileSync(join(folder, 'index.html')), Buffer.from('new\n'), w.fake.readFile(MANIFEST_FILE)!];
	assert.deepEqual(requests.map((q) => q.blob).sort(), uploaded.map(gitBlobId).sort());
	assert.deepEqual(w.fake.readFile(`${dirOf('car-sale')}/index.html`), readFileSync(join(folder, 'index.html')));
	assert.deepEqual(w.fake.readFile(`${dirOf('car-sale')}/img/photo.png`), PHOTO);
	assert.deepEqual(w.fake.readFile(`${dirOf('car-sale')}/img/video.mp4`), video);
	assert.equal(w.fake.readFile(`${dirOf('car-sale')}/old-only.txt`), undefined);
});

test('update: a symlink or submodule in the Artifact is never an unchanged file, whatever its id: a regular file replaces it', async (t) => {
	for (const mode of ['120000', '160000'] as const) {
		const w = await world(t);
		const folder = w.makeFolder();
		const photo = `${dirOf('car-sale')}/img/photo.png`;
		w.fake.commitFiles(
			'publish: car-sale',
			{ [`${dirOf('car-sale')}/index.html`]: readFileSync(join(folder, 'index.html')), [photo]: PHOTO },
			{ modes: { [photo]: mode } },
		);
		const r = await w.run(['update', 'car-sale', folder]);
		assert.equal(r.code, 0, r.stderr);
		assert.doesNotMatch(r.stderr, /nothing changed/);
		assert.equal(w.fake.modeOf(photo), '100644');
		assert.deepEqual(w.fake.readFile(photo), PHOTO);
	}
});

test('update: a changed Media file alone is a change', async (t) => {
	const w = await world(t);
	const folder = w.makeFolder();
	w.fake.commitFiles('publish: car-sale', {
		[`${dirOf('car-sale')}/index.html`]: readFileSync(join(folder, 'index.html')),
		[`${dirOf('car-sale')}/img/photo.png`]: 'other bytes',
	});
	const r = await w.run(['update', 'car-sale', folder]);
	assert.equal(r.code, 0, r.stderr);
	assert.doesNotMatch(r.stderr, /nothing changed/);
	assert.deepEqual(w.fake.readFile(`${dirOf('car-sale')}/img/photo.png`), PHOTO);
});

test('update: the same change twice: the second says nothing changed', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const html = w.makeHtml();
	assert.equal((await w.run(['update', 'car-sale', html])).code, 0);
	const head = w.fake.head();
	const r = await w.run(['update', 'car-sale', html]);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /nothing changed/);
	assert.equal(w.fake.head(), head);
});

test('get → edit → update: the edit lands and nested Media stay unchanged on main', async (t) => {
	const w = await world(t);
	const deep = Buffer.from('deep\r\n\x00\xff');
	w.fake.commitFiles('publish: car-sale', {
		[`${dirOf('car-sale')}/index.html`]: '<title>nested</title>\n',
		[`${dirOf('car-sale')}/img/photo.png`]: PHOTO,
		[`${dirOf('car-sale')}/img/deep/note.txt`]: deep,
	});
	const out = join(w.dir, 'edit');
	let r = await w.run(['get', 'car-sale', out]);
	assert.equal(r.code, 0, r.stderr);
	writeFileSync(join(out, 'index.html'), '<title>edited</title>\n');
	r = await w.run(['update', 'car-sale', out]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('car-sale'));
	assert.equal(w.fake.readFile(`${dirOf('car-sale')}/index.html`)?.toString(), '<title>edited</title>\n');
	assert.deepEqual(w.fake.readFile(`${dirOf('car-sale')}/img/deep/note.txt`), deep);
	assert.deepEqual(w.fake.readFile(`${dirOf('car-sale')}/img/photo.png`), PHOTO);
	// only the edited file (and the manifest) changed
	assert.deepEqual(w.fake.changedPaths(w.fake.head()), [MANIFEST_FILE, `${dirOf('car-sale')}/index.html`]);
});

// --- delete ----------------------------------------------------------------

test("delete: removes the whole folder in one commit 'delete: <slug>' touching only it and the manifest, and says the Link no longer works", async (t) => {
	const w = await world(t);
	seedFolder(w, 'car-sale');
	w.fake.seedArtifact('other');
	const before = w.fake.head();
	const r = await w.run(['delete', 'car-sale']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout, `deleted car-sale: ${linkFor('car-sale')} no longer works\n`);
	const head = w.fake.commit(w.fake.head());
	assert.deepEqual(head.parents, [before]);
	assert.equal(head.message, 'delete: car-sale');
	assert.deepEqual(w.fake.changedPaths(head.sha), [MANIFEST_FILE, `${dirOf('car-sale')}/img/old.png`, `${dirOf('car-sale')}/index.html`, `${dirOf('car-sale')}/old-only.txt`]);
	assert.deepEqual(w.fake.artifactFolders(), ['other']);
});

test('delete: the slug can be published again afterwards', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	assert.equal((await w.run(['delete', 'car-sale'])).code, 0);
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('car-sale'));
});

test('delete: an unknown slug fails clearly and commits nothing', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['delete', 'nope']);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /nope/);
	assert.match(r.stderr, /no Artifact/);
	assertNothingCommitted(w, before);
});

test('delete: Site files and Reserved or malformed names are refused, Site files stay', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	for (const name of [...BAD_NAMES, smokeUnknownName()]) {
		const r = await w.run(['delete', name]);
		assert.notEqual(r.code, 0, `'${name}' should be refused`);
		assertNothingCommitted(w, before);
	}
	assert.ok(w.fake.readFile(`${SITE.artifactFolder}/index.html`));
	assert.ok(w.fake.readFile(`${SITE.artifactFolder}/robots.txt`));
});

test('delete: a failed deploy exits non-zero, nothing on stdout, and says not to run it again', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.deployMode = 'failure';
	const r = await w.run(['delete', 'car-sale']);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /deploy run/);
	assert.ok(r.stderr.includes(linkFor('car-sale')), r.stderr);
	assert.ok(r.stderr.includes("Don't run delete again"), r.stderr);
	assert.ok(r.stderr.includes(`re-run the newest ${SITE.deployWorkflow} run on main`), r.stderr);
});

test('delete: wrong number of arguments prints usage and commits nothing', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const before = w.fake.head();
	for (const args of [['delete'], ['delete', 'car-sale', 'extra']]) {
		const r = await w.run(args);
		assert.equal(r.code, 2);
		assert.match(r.stderr, /usage: artdrop delete <slug>/);
	}
	assertNothingCommitted(w, before);
});

test('delete: a push from another machine meanwhile is built on, not lost', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.changeMode = { kind: 'lostRace', times: 2 };
	const r = await w.run(['delete', 'car-sale']);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(w.fake.artifactFolders(), []);
});

test('delete: another machine changing the same Artifact meanwhile fails clearly, nothing is committed', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.changeMode = { kind: 'conflictingChange', name: 'car-sale', html: '<title>other machine</title>\n' };
	const r = await w.run(['delete', 'car-sale']);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /another machine/);
	assert.match(r.stderr, /nothing was deleted/);
	assert.deepEqual(w.fake.artifactFolders(), ['car-sale']);
});

test('update and delete: an Artifact deleted on another machine counts as unknown, before or during the change', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.changeArtifact('delete', 'car-sale', {});
	for (const args of [['update', 'car-sale', w.makeHtml()], ['delete', 'car-sale']]) {
		const r = await w.run(args);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /no Artifact/);
	}
	// during: it disappears between the read and the ref update
	w.fake.seedArtifact('gone-soon');
	w.fake.changeMode = { kind: 'conflictingChange', name: 'gone-soon', html: null };
	const before = w.fake.head();
	const r = await w.run(['update', 'gone-soon', w.makeHtml()]);
	assert.notEqual(r.code, 0);
	assert.match(r.stderr, /no Artifact/);
	assert.equal(w.fake.commit(w.fake.head()).parents[0], before);
	assert.deepEqual(w.fake.artifactFolders(), []);
});

test('update and delete: a token GitHub refuses is shown as GitHub said it, nothing committed', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const before = w.fake.head();
	w.fake.changeMode = { kind: 'authFailure', as: 'read-only' };
	for (const args of [['update', 'car-sale', w.makeHtml()], ['delete', 'car-sale']]) {
		const r = await w.run(args);
		assert.notEqual(r.code, 0);
		assert.match(r.stderr, /Resource not accessible/);
	}
	assertNothingCommitted(w, before);
});

test('update: a change that landed but answered an error is kept and named, not repeated', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.changeMode = { kind: 'landsButErrors', answer: '502' };
	const r = await w.run(['update', 'car-sale', w.makeHtml()]);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.ok(r.stderr.includes(`not confirmed live: ${linkFor('car-sale')}`), r.stderr);
	assert.ok(r.stderr.includes("Don't run update again"), r.stderr);
	assert.equal(w.fake.commit(w.fake.head()).message, 'update: car-sale');
});

