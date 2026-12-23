// Publish checks: warnings only, on stderr, for index.html. Every case runs the
// CLI end to end: the page is published (or updated) and its warnings read
// from stderr; the title reading is seen through `list`.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SITE, goodPage, linkFor, world } from './helpers.ts';

const NAME = 'checked';
const LINK = linkFor(NAME);
// the good page, with one piece replaced
const without = (from: string | RegExp, to = '') => goodPage(LINK).replace(from, to);

// warnings: publishes `html` as page.html at the Named Link NAME and returns
// the warning lines on stderr (the publish itself must succeed).
async function warnings(t: TestContext, html: string): Promise<string[]> {
	const w = await world(t);
	const page = join(w.dir, 'page.html');
	writeFileSync(page, html);
	const r = await w.run(['publish', page, NAME]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, LINK);
	return r.stderr.split('\n').filter((l) => l.startsWith('artdrop: warning: '));
}

test('checks: a page passing every check gives no warning', async (t) => {
	assert.deepEqual(await warnings(t, goodPage(LINK)), []);
});

test('checks: og:image absolute, tags in any order and case, name attribute in any case pass', async (t) => {
	const html = without('</head>', `<meta property="og:image" content="${LINK}og.jpg"></head>`)
		.replace('name="viewport"', 'NAME="Viewport"')
		.replace('property="og:title"', 'PROPERTY="OG:Title"');
	assert.deepEqual(await warnings(t, html), []);
});

test('checks: no <title> warns, naming the file', async (t) => {
	const w = await warnings(t, without(/<title>.*<\/title>\n/));
	assert.equal(w.length, 1, w.join('\n'));
	assert.match(w[0]!, /page\.html has no <title>/);
});

test('checks: a blank <title> warns as missing', async (t) => {
	const w = await warnings(t, without('Good page</title>', ' \n</title>'));
	assert.equal(w.length, 1, w.join('\n'));
	assert.match(w[0]!, /no <title>/);
});

test('checks: a <title> inside an inline <svg> is not the page title', async (t) => {
	const html = without(/<title>.*<\/title>\n/).replace('<p>', '<svg><title>icon</title></svg><p>');
	assert.match((await warnings(t, html)).join('\n'), /no <title>/);
});

test('checks: no viewport meta tag warns', async (t) => {
	const w = await warnings(t, without(/<meta name="viewport"[^>]*>\n/));
	assert.equal(w.length, 1, w.join('\n'));
	assert.match(w[0]!, /no viewport meta tag/);
});

test('checks: each missing link-preview tag is named', async (t) => {
	const one = await warnings(t, without(/<meta property="og:description"[^>]*>\n/));
	assert.equal(one.length, 1, one.join('\n'));
	assert.match(one[0]!, /missing link-preview tags: og:description$/);
	const all = await warnings(t, goodPage(LINK).replace(/<meta property="og:[^>]*>\n/g, ''));
	assert.match(all.join('\n'), /missing link-preview tags: og:title, og:description, og:url$/m);
});

test('checks: a link-preview tag present but empty counts as missing', async (t) => {
	const w = await warnings(t, without('content="Good page">', 'content=" ">'));
	assert.equal(w.length, 1, w.join('\n'));
	assert.match(w[0]!, /missing link-preview tags: og:title$/);
});

test("checks: og:url that is not the Artifact's Link warns, naming both", async (t) => {
	const other = `${SITE.linkBase}/other/`;
	const w = await warnings(t, without(`content="${LINK}"`, `content="${other}"`));
	assert.equal(w.length, 1, w.join('\n'));
	assert.ok(w[0]!.includes(`og:url ${other}`) && w[0]!.includes(LINK), w[0]);
});

for (const src of ['og.jpg', '/og.jpg', '//a.example/og.jpg']) {
	test(`checks: a relative og:image (${src}) warns`, async (t) => {
		const w = await warnings(t, without('</head>', `<meta property="og:image" content="${src}"></head>`));
		assert.equal(w.length, 1, w.join('\n'));
		assert.match(w[0]!, /relative og:image/);
	});
}

test('checks: update runs the same checks on the new index.html', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact(NAME, goodPage(LINK));
	const page = join(w.dir, 'page.html');
	writeFileSync(page, without(/<meta name="viewport"[^>]*>\n/));
	const r = await w.run(['update', NAME, page]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, LINK);
	assert.match(r.stderr, /^artdrop: warning: .*page\.html has no viewport meta tag/m);
});

test('title: read as a browser does (CRLF, extra spaces, entities), as list shows it', async (t) => {
	const w = await world(t);
	const page = join(w.dir, 'page.html');
	for (const [name, html] of [['spaces', '<HTML><TITLE lang="en">\r\n  My   page\n</TITLE>'], ['entity', '<title>A &amp; B</title>']] as const) {
		writeFileSync(page, html);
		const published = await w.run(['publish', page, name]);
		assert.equal(published.code, 0);
		assert.doesNotMatch(published.stderr, /<title>/);
	}
	const r = await w.run(['list']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stdout, /^spaces · My page · /m);
	assert.match(r.stdout, /^entity · A & B · /m);
});

test('publish: every problem warns on stderr, the Link stays the last stdout line, the bytes are unchanged', async (t) => {
	const w = await world(t);
	const html = join(w.dir, 'bare.html');
	writeFileSync(html, '<p>nothing</p>');
	const r = await w.run(['publish', html, 'bare']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('bare'));
	for (const re of [/has no <title>/, /no viewport meta tag/, /missing link-preview tags: og:title, og:description, og:url/]) assert.match(r.stderr, re);
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/bare/index.html`), readFileSync(html));
});

test('publish: a random Link is checked against its own Link', async (t) => {
	const w = await world(t);
	const html = join(w.dir, 'wrong.html');
	writeFileSync(html, goodPage(`${SITE.linkBase}/nope/`));
	const r = await w.run(['publish', html]);
	assert.equal(r.code, 0, r.stderr);
	assert.ok(r.stderr.includes(`not this Artifact's Link ${r.lastLine}`), r.stderr);
});

test('publish: a folder is checked on its index.html only; a good one prints no warning', async (t) => {
	const w = await world(t);
	const dir = w.makeFolder();
	writeFileSync(join(dir, 'index.html'), goodPage(linkFor('good')));
	writeFileSync(join(dir, 'img', 'extra.html'), '<p>no title, not checked</p>');
	const r = await w.run(['publish', dir, 'good']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
});
