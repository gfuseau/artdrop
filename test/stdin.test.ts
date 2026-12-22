// `artdrop publish - [name]`: the page read from stdin, driven as a black box
// against the fake GitHub.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { MAX_FILE_BYTES, SITE, SLUG_REGEX, goodPage, linkFor, publishedSlug, world } from './helpers.ts';

const indexOf = (slug: string) => `${SITE.artifactFolder}/${slug}/index.html`;

test('publish -: the page on stdin lands byte for byte as index.html at a random Link, printed last', async (t) => {
	const w = await world(t);
	const html = Buffer.from('<!doctype html>\r\n<title>Odd</title>\r\n<p>\xff\x00caf\xc3\xa9</p>', 'latin1');
	const r = await w.run(['publish', '-'], { stdin: html });
	assert.equal(r.code, 0, r.stderr);
	const slug = publishedSlug(w.fake);
	assert.match(slug ?? '', SLUG_REGEX);
	assert.equal(r.stdout, `${linkFor(slug!)}\n`);
	assert.deepEqual(w.fake.readFile(indexOf(slug!)), html);
});

test('publish - <name>: the page on stdin goes to the Named Link, {{ARTIFACT_LINK}} replaced, with no warning', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', '-', 'car-sale'], { stdin: goodPage('{{ARTIFACT_LINK}}') });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	assert.equal(r.lastLine, linkFor('car-sale'));
	assert.equal(w.fake.readFile(indexOf('car-sale'))?.toString(), goodPage(linkFor('car-sale')));
});

test('publish -: the page on stdin is checked like a file, and warnings say it came from stdin', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', '-'], { stdin: '<p>bare</p>' });
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /^artdrop: warning: stdin has no <title>/m);
	assert.match(r.stderr, /^artdrop: warning: stdin has no viewport meta tag/m);
});

test('publish -: empty stdin is refused, says so, and asks GitHub nothing', async (t) => {
	const w = await world(t);
	// an empty pipe, and no stdin at all
	for (const stdin of ['', undefined]) {
		const r = await w.run(['publish', '-'], { stdin });
		assert.equal(r.code, 1);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /^artdrop: stdin is empty/);
	}
	assert.deepEqual(w.fake.requests, []);
});

test('publish -: a page on stdin over the size limit is refused, nothing committed', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['publish', '-'], { stdin: Buffer.alloc(MAX_FILE_BYTES + 1) });
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /refusing stdin: it is over 25 MiB/);
	assert.equal(w.fake.head(), before);
});

test('publish ./-: a file really named - is still published from disk', async (t) => {
	const w = await world(t);
	writeFileSync(join(w.cwd, '-'), '<title>from disk</title>');
	const r = await w.run(['publish', './-', 'dash'], { stdin: '<title>from stdin</title>' });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(w.fake.readFile(indexOf('dash'))?.toString(), '<title>from disk</title>');
});
