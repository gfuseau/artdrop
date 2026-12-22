// {{ARTIFACT_LINK}} in index.html, driven as a black box against the fake
// GitHub: the page that lands holds the Artifact's Link in its place.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENV } from '../src/config.ts';
import { SITE_CONFIG_FILE } from './fake-github.ts';
import { MAX_FILE_BYTES, SITE, goodPage, linkFor, publishedSlug, world } from './helpers.ts';

const indexOf = (slug: string) => `${SITE.artifactFolder}/${slug}/index.html`;

// A page that passes every check, og:image included, for the Artifact at `link`.
const pageWithImage = (link: string) => goodPage(link).replace('</head>', `<meta property="og:image" content="${link}og.jpg"></head>`);
const TEMPLATE = pageWithImage('{{ARTIFACT_LINK}}');

test('publish: {{ARTIFACT_LINK}} becomes the random Link everywhere in index.html, so one publish gives a full link preview and no warning', async (t) => {
	const w = await world(t);
	const page = join(w.dir, 'page.html');
	writeFileSync(page, TEMPLATE);
	const r = await w.run(['publish', page]);
	assert.equal(r.code, 0, r.stderr);
	const slug = publishedSlug(w.fake)!;
	assert.equal(r.lastLine, linkFor(slug));
	assert.equal(r.stderr, '');
	assert.equal(w.fake.readFile(indexOf(slug))?.toString(), pageWithImage(linkFor(slug)));
	// the author's own file keeps the placeholder
	assert.equal(readFileSync(page, 'utf8'), TEMPLATE);
});

test('publish: {{ARTIFACT_LINK}} becomes a Named Link the same way, in the title list shows too', async (t) => {
	const w = await world(t);
	const page = join(w.dir, 'page.html');
	writeFileSync(page, TEMPLATE.replace('<title>Good page', '<title>At {{ARTIFACT_LINK}}'));
	const r = await w.run(['publish', page, 'car-sale']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	assert.equal(w.fake.readFile(indexOf('car-sale'))?.toString(), pageWithImage(linkFor('car-sale')).replace('<title>Good page', `<title>At ${linkFor('car-sale')}`));
	assert.match((await w.run(['list'])).stdout, new RegExp(`^car-sale · At ${linkFor('car-sale')} · `));
});

test('update: {{ARTIFACT_LINK}} becomes the Link, and the same template again is nothing changed', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const page = join(w.dir, 'page.html');
	writeFileSync(page, TEMPLATE);
	const first = await w.run(['update', 'car-sale', page]);
	assert.equal(first.code, 0, first.stderr);
	assert.equal(first.stderr, '');
	assert.equal(w.fake.readFile(indexOf('car-sale'))?.toString(), pageWithImage(linkFor('car-sale')));
	const head = w.fake.head();
	const again = await w.run(['update', 'car-sale', page]);
	assert.equal(again.code, 0, again.stderr);
	assert.match(again.stderr, /nothing changed/);
	assert.doesNotMatch(again.stderr, /warning/);
	assert.equal(again.lastLine, linkFor('car-sale'));
	assert.equal(w.fake.head(), head);
});

test('update: the template an Artifact was published from is nothing changed', async (t) => {
	const w = await world(t);
	const page = join(w.dir, 'page.html');
	writeFileSync(page, TEMPLATE);
	assert.equal((await w.run(['publish', page])).code, 0);
	const head = w.fake.head();
	const r = await w.run(['update', publishedSlug(w.fake)!, page]);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stderr, /nothing changed/);
	assert.doesNotMatch(r.stderr, /warning/);
	assert.equal(w.fake.head(), head);
});

test('publish: around {{ARTIFACT_LINK}} every byte is kept, UTF-8 or not, and a Link with special characters goes in as it is', async (t) => {
	const w = await world(t);
	// `$&` is special in a replacement string, and é has two bytes in UTF-8
	w.fake.commitFiles('site: move', { [SITE_CONFIG_FILE]: JSON.stringify({ ...SITE, linkBase: 'https://$&é.example' }) });
	const page = join(w.dir, 'odd.html');
	const odd = Buffer.from([0xff, 0x00, 0x0d, 0x0a, 0xc3, 0xa9, 0x80]);
	writeFileSync(page, Buffer.concat([odd, Buffer.from('{{ARTIFACT_LINK}}'), odd, Buffer.from('{{ARTIFACT_LINK}}')]));
	const r = await w.run(['publish', page, 'odd']);
	assert.equal(r.code, 0, r.stderr);
	const link = Buffer.from('https://$&é.example/odd/');
	assert.deepEqual(w.fake.readFile(indexOf('odd')), Buffer.concat([odd, link, odd, link]));
});

test('publish and update: without the exact {{ARTIFACT_LINK}}, index.html lands byte for byte; other files keep even that', async (t) => {
	const w = await world(t);
	const folder = join(w.dir, 'folder');
	mkdirSync(join(folder, 'sub'), { recursive: true });
	const index = Buffer.from('<title>x</title>\r\n{{artifact_link}} {{ ARTIFACT_LINK }} {ARTIFACT_LINK} \xff\x00', 'latin1');
	writeFileSync(join(folder, 'index.html'), index);
	writeFileSync(join(folder, 'notes.txt'), '{{ARTIFACT_LINK}}');
	writeFileSync(join(folder, 'sub', 'index.html'), '{{ARTIFACT_LINK}}');
	w.fake.seedArtifact('updated');
	for (const [slug, args] of [['published', ['publish', folder, 'published']], ['updated', ['update', 'updated', folder]]] as const) {
		const r = await w.run([...args]);
		assert.equal(r.code, 0, r.stderr);
		assert.deepEqual(w.fake.readFile(indexOf(slug)), index);
		for (const f of ['notes.txt', 'sub/index.html']) assert.equal(w.fake.readFile(`${SITE.artifactFolder}/${slug}/${f}`)?.toString(), '{{ARTIFACT_LINK}}');
	}
});

test('publish: a random Link chosen again after a lost race is the one in the page', async (t) => {
	const w = await world(t);
	const page = join(w.dir, 'page.html');
	writeFileSync(page, TEMPLATE);
	w.fake.changeMode = { kind: 'namedRace', name: 'first222', html: '<title>theirs</title>' };
	const r = await w.run(['publish', page], { env: { [ENV.testSlugs]: 'first222 second33' } });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('second33'));
	assert.equal(w.fake.readFile(indexOf('second33'))?.toString(), pageWithImage(linkFor('second33')));
});

test('publish: a page that {{ARTIFACT_LINK}} takes over the size limit is refused, nothing committed', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const page = join(w.dir, 'big.html');
	writeFileSync(page, Buffer.concat([Buffer.from('{{ARTIFACT_LINK}}'), Buffer.alloc(MAX_FILE_BYTES - 17)]));
	const r = await w.run(['publish', page]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /big\.html: it is over 25 MiB/);
	assert.equal(w.fake.head(), before);
});
