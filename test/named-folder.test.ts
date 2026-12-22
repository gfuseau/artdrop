// `artdrop publish <file|dir> [name]`: Named Links, folder input, Media and
// the input checks made before anything is committed. Black box, against the
// fake GitHub.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { MANIFEST_FILE, siteFiles } from './fake-github.ts';
import { MAX_FILE_BYTES, PHOTO, goodPage, SITE, SLUG_REGEX, linkFor, makeFileOf, publishedSlug, smokeUnknownName, world } from './helpers.ts';

// --- Named ---------------------------------------------------------------

test('publish: a file with a name is published at that Link exactly', async (t) => {
	const w = await world(t);
	const html = w.makeHtml();
	const r = await w.run(['publish', html, 'car-sale']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('car-sale'));
	assert.equal(w.fake.commit(w.fake.head()).message, 'publish: car-sale');
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/car-sale/index.html`), readFileSync(html));
});

test('publish: names with digits and single hyphens are accepted', async (t) => {
	const w = await world(t);
	for (const n of ['a', '2024-menu', 'a1-b2-c3', '7']) {
		const r = await w.run(['publish', w.makeHtml(), n]);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.lastLine, linkFor(n));
	}
});

test('publish: malformed names are refused, named, and nothing is committed', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	for (const n of ['Car-Sale', 'car_sale', 'car--sale', '-car', 'car-', 'car sale', 'car/sale', 'a/../b', 'café', '']) {
		// after `--`, so `-car` reaches the name check rather than being read as an option
		const r = await w.run(['publish', w.makeHtml(), '--', n]);
		assert.equal(r.code, 1, `${n}: ${r.stderr}`);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /not a valid name/);
		assert.ok(r.stderr.includes(`'${n}'`), r.stderr);
		assert.equal(w.fake.head(), before);
	}
});

test('publish: a name that looks like an option is a usage error, and nothing is committed', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['publish', w.makeHtml(), '-car']);
	assert.equal(r.code, 2);
	assert.match(r.stderr, /usage: artdrop publish/);
	assert.equal(w.fake.head(), before);
});

test("publish: names that clash with the Site's own files are refused as reserved, nothing committed", async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	for (const n of ['index.html', 'index', '404.html', '404', 'robots.txt', 'robots', '_headers', '_hidden', '.git', '.well-known', '../x']) {
		const r = await w.run(['publish', w.makeHtml(), n]);
		assert.equal(r.code, 1, `${n}: ${r.stderr}`);
		assert.ok(r.stderr.includes(`'${n}' is reserved`), r.stderr);
		assert.equal(w.fake.head(), before);
	}
});

test('publish: every top-level Site file is reserved, with and without its extension', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const files = siteFiles();
	assert.ok(files.length >= 3, `the real Site's files: ${files}`);
	for (const f of files) {
		for (const n of new Set([f, f.replace(/\.[^.]*$/, '')])) {
			const r = await w.run(['publish', w.makeHtml(), n]);
			assert.match(r.stderr, /is reserved/, n);
			assert.equal(w.fake.head(), before);
		}
	}
});

test('publish: Reserved names are read from the Site on main, not from the local checkout', async (t) => {
	const w = await world(t);
	w.fake.commitFiles('site: add a file', { [`${SITE.artifactFolder}/sitemap.xml`]: '<urlset/>' });
	const before = w.fake.head();
	for (const n of ['sitemap', 'sitemap.xml']) {
		const r = await w.run(['publish', w.makeHtml(), n]);
		assert.equal(r.code, 1);
		assert.ok(r.stderr.includes(`'${n}' is reserved`), r.stderr);
		assert.equal(w.fake.head(), before);
	}
});

test("publish: refuses the smoke check's unknown path, so no Named Artifact can take it", async (t) => {
	const w = await world(t);
	const name = smokeUnknownName();
	const before = w.fake.head();
	const r = await w.run(['publish', w.makeHtml(), name]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /not a valid name/);
	assert.equal(w.fake.head(), before);
});

test('publish: a taken name is refused, says to use update, and the Artifact is untouched', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const before = w.fake.head();
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /'car-sale' is already taken/);
	assert.match(r.stderr, /update/);
	assert.equal(w.fake.head(), before);
	assert.equal(w.fake.readFile(`${SITE.artifactFolder}/car-sale/index.html`)?.toString(), '<title>seed</title>\n');
});

// --- Folder input and Media ---------------------------------------------

test('publish: a folder with index.html and Media publishes, Media next to the page, bytes identical', async (t) => {
	const w = await world(t);
	const dir = w.makeFolder();
	const before = w.fake.head();
	const r = await w.run(['publish', dir, 'gallery']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('gallery'));
	const head = w.fake.commit(w.fake.head());
	assert.equal(head.message, 'publish: gallery');
	assert.deepEqual(head.parents, [before]);
	// one commit, only that Artifact's folder and the manifest, every byte as on disk
	const folder = `${SITE.artifactFolder}/gallery`;
	assert.deepEqual(w.fake.changedPaths(head.sha), [MANIFEST_FILE, `${folder}/img/photo.png`, `${folder}/index.html`]);
	assert.deepEqual(w.fake.readFile(`${folder}/index.html`), readFileSync(join(dir, 'index.html')));
	assert.deepEqual(w.fake.readFile(`${folder}/img/photo.png`), PHOTO);
});

test('publish: a folder without a name gets a random slug', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', w.makeFolder()]);
	assert.equal(r.code, 0, r.stderr);
	const slug = publishedSlug(w.fake);
	assert.match(slug ?? '', SLUG_REGEX);
	assert.equal(r.lastLine, linkFor(slug!));
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/${slug}/img/photo.png`), PHOTO);
});

test('publish: a relative folder path works from any directory, trailing slash included', async (t) => {
	const w = await world(t);
	w.makeFolder('elsewhere/rel');
	const r = await w.run(['publish', 'rel/', 'rel-folder']);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/rel-folder/img/photo.png`), PHOTO);
});

test('publish: a folder without a top-level index.html is refused and nothing is committed', async (t) => {
	const w = await world(t);
	const dir = join(w.dir, 'noindex');
	mkdirSync(join(dir, 'sub'), { recursive: true });
	writeFileSync(join(dir, 'sub', 'index.html'), '<title>deep</title>');
	const before = w.fake.head();
	const r = await w.run(['publish', dir, 'nope']);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /noindex has no top-level index\.html/);
	assert.equal(w.fake.head(), before);
});

test('publish: a path that is neither a file nor a folder is refused, named, nothing committed', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['publish', join(w.dir, 'missing')]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /not a file or folder: .*missing/);
	assert.equal(w.fake.head(), before);
});

test('publish: a folder containing a symlink is refused, naming it, nothing committed', async (t) => {
	const w = await world(t);
	const dir = w.makeFolder();
	symlinkSync(w.makeHtml(), join(dir, 'img', 'shortcut.html'));
	const before = w.fake.head();
	const r = await w.run(['publish', dir]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /symlink/);
	assert.match(r.stderr, /img\/shortcut\.html/);
	assert.equal(w.fake.head(), before);
});

test('publish: a symlink given as the input itself is followed', async (t) => {
	const w = await world(t);
	const html = w.makeHtml();
	const link = join(w.dir, 'link.html');
	symlinkSync(html, link);
	const r = await w.run(['publish', link, 'via-link']);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/via-link/index.html`), readFileSync(html));
});

// --- Size limit ------------------------------------------------------------

test('publish: a file over the limit is refused, names the file, nothing committed', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['publish', makeFileOf(join(w.dir, 'huge.html'), MAX_FILE_BYTES + 1), 'big']);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /huge\.html/);
	assert.match(r.stderr, new RegExp(`over ${SITE.maxFileMiB} MiB`));
	assert.equal(w.fake.head(), before);
});

test('publish: a Media file over the limit inside a folder is refused, names the file, nothing committed', async (t) => {
	const w = await world(t);
	const dir = w.makeFolder();
	makeFileOf(join(dir, 'img', 'movie.mp4'), MAX_FILE_BYTES + 1);
	const before = w.fake.head();
	const r = await w.run(['publish', dir, 'film']);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /img\/movie\.mp4/);
	assert.equal(w.fake.head(), before);
});

test('publish: a symlinked file over the size limit is refused, naming it', async (t) => {
	const w = await world(t);
	const link = join(w.dir, 'link.html');
	symlinkSync(makeFileOf(join(w.dir, 'huge.html'), MAX_FILE_BYTES + 1), link);
	const before = w.fake.head();
	const r = await w.run(['publish', link]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /link\.html/);
	assert.equal(w.fake.head(), before);
});

test('publish: a file exactly at the limit is accepted', async (t) => {
	const w = await world(t);
	const dir = w.makeFolder();
	makeFileOf(join(dir, 'exact.bin'), MAX_FILE_BYTES);
	const r = await w.run(['publish', dir, 'exact']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(w.fake.readFile(`${SITE.artifactFolder}/exact/exact.bin`)?.length, MAX_FILE_BYTES);
});

// --- Title warning -----------------------------------------------------------

test('publish: a file without <title> warns on stderr, still publishes, bytes unchanged', async (t) => {
	const w = await world(t);
	const html = join(w.dir, 'untitled.html');
	writeFileSync(html, '<!doctype html><p>no title here</p>\n');
	const r = await w.run(['publish', html, 'untitled']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /^artdrop: warning: .*untitled\.html has no <title>/m);
	assert.equal(r.stdout, `${linkFor('untitled')}\n`);
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/untitled/index.html`), readFileSync(html));
});

test('publish: a folder whose index.html has no <title> warns and publishes', async (t) => {
	const w = await world(t);
	const dir = w.makeFolder();
	writeFileSync(join(dir, 'index.html'), '<p>bare</p>');
	const r = await w.run(['publish', dir, 'bare']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /warning: .*index\.html has no <title>/);
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/bare/index.html`), Buffer.from('<p>bare</p>'));
});

test('publish: an empty <title> counts as missing', async (t) => {
	const w = await world(t);
	const html = join(w.dir, 'empty.html');
	writeFileSync(html, '<title> \n </title><p>x</p>');
	const r = await w.run(['publish', html, 'empty']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /warning/);
});

test('publish: a titled page gives no warning, and <TITLE> in any case, with attributes or over lines counts', async (t) => {
	const w = await world(t);
	const good = join(w.dir, 'good.html');
	writeFileSync(good, goodPage(linkFor('plain')));
	let r = await w.run(['publish', good, 'plain']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	const html = join(w.dir, 'upper.html');
	writeFileSync(html, '<HTML><TITLE lang="en">\r\n  My page\n</TITLE>');
	r = await w.run(['publish', html, 'upper']);
	assert.equal(r.code, 0, r.stderr);
	assert.doesNotMatch(r.stderr, /<title>/);
});

test('publish: a refused input gives no title warning', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('taken');
	const html = join(w.dir, 'untitled.html');
	writeFileSync(html, '<p>no title</p>');
	const r = await w.run(['publish', html, 'taken']);
	assert.equal(r.code, 1);
	assert.doesNotMatch(r.stderr, /warning/);
});
