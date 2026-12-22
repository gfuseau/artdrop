// `artdrop publish <file>`, driven as a black box against the fake GitHub.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ENV } from '../src/config.ts';
import { MANIFEST_FILE, SITE_CONFIG_FILE } from './fake-github.ts';
import { SITE, SLUG_REGEX, linkFor, publishedSlug, world } from './helpers.ts';

test("publish: creates a random-slug Artifact in one commit 'publish: <slug>' and prints its Link last", async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	// odd bytes: CRLF, a byte that is not UTF-8, no final newline
	const html = join(w.dir, 'odd.html');
	writeFileSync(html, Buffer.from('<!doctype html>\r\n<title>Odd</title>\r\n<p>\xff\x00caf\xc3\xa9</p>', 'latin1'));
	const r = await w.run(['publish', html]);
	assert.equal(r.code, 0, r.stderr);
	const slug = publishedSlug(w.fake);
	assert.match(slug ?? '', SLUG_REGEX);
	assert.equal(r.lastLine, linkFor(slug!));
	const head = w.fake.commit(w.fake.head());
	assert.equal(head.message, `publish: ${slug}`);
	assert.deepEqual(head.parents, [before]);
	// one commit, touching only that Artifact's index.html (byte for byte) and the manifest
	assert.deepEqual(w.fake.changedPaths(head.sha), [MANIFEST_FILE, `${SITE.artifactFolder}/${slug}/index.html`]);
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/${slug}/index.html`), readFileSync(html));
});

test('publish: accepts a relative path, from any directory', async (t) => {
	const w = await world(t);
	const html = w.makeHtml('rel.html');
	const r = await w.run(['publish', 'rel.html'], { cwd: dirname(html) });
	assert.equal(r.code, 0, r.stderr);
	const slug = publishedSlug(w.fake);
	assert.equal(r.lastLine, linkFor(slug!));
	assert.deepEqual(w.fake.readFile(`${SITE.artifactFolder}/${slug}/index.html`), readFileSync(html));
});

test('publish: slugs only use the agreed alphabet and length', async (t) => {
	const w = await world(t);
	const html = w.makeHtml();
	for (let i = 0; i < 6; i++) {
		const r = await w.run(['publish', html]);
		assert.equal(r.code, 0, r.stderr);
		assert.match(publishedSlug(w.fake) ?? '', SLUG_REGEX);
	}
});

test('publish: a random slug that is already taken is regenerated', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('taken111');
	const r = await w.run(['publish', w.makeHtml()], { env: { [ENV.testSlugs]: 'taken111 fresh222' } });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('fresh222'));
	// the taken Artifact is untouched
	assert.equal(w.fake.readFile(`${SITE.artifactFolder}/taken111/index.html`)?.toString(), '<title>seed</title>\n');
});

test('publish: the Link is printed only once the deploy run for its commit has succeeded', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	const run = w.fake.runs.find((x) => x.head_sha === w.fake.head());
	assert.ok(run, 'a deploy run exists for the published commit');
	// the success mode answers in_progress first, so this took a second look
	assert.equal(run.status, 'completed');
	assert.equal(run.conclusion, 'success');
	assert.ok(run.views >= 2);
	assert.equal(r.stdout, `${r.lastLine}\n`, 'stdout carries only the Link');
});

test('publish: only asks GitHub about the deploy workflow named in the Site config', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	const actions = w.fake.requests.filter((q) => q.path.includes('/actions/'));
	assert.ok(actions.some((q) => q.path.endsWith(`/actions/workflows/${SITE.deployWorkflow}/runs`)));
	for (const q of actions) assert.match(q.path, new RegExp(`/actions/(workflows/${SITE.deployWorkflow.replace('.', '\\.')}/runs|runs/\\d+)$`));
});

test("publish: reads the Site's facts from the Site config on main, not from the local checkout", async (t) => {
	const w = await world(t);
	const changed = { ...SITE, linkBase: 'https://elsewhere.example', artifactFolder: 'pages' };
	w.fake.commitFiles('site: move', { [SITE_CONFIG_FILE]: JSON.stringify(changed) });
	const r = await w.run(['publish', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	const paths = w.fake.changedPaths(w.fake.head()).filter((p) => p !== MANIFEST_FILE);
	const slug = paths[0]?.match(/^pages\/([^/]+)\/index\.html$/)?.[1];
	assert.ok(slug, paths.join());
	assert.equal(r.lastLine, `https://elsewhere.example/${slug}/`);
});

test('publish: refuses a missing file and commits nothing', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['publish', join(w.dir, 'nope.html')]);
	assert.notEqual(r.code, 0);
	assert.match(r.stderr, /nope\.html/);
	assert.equal(r.stdout, '');
	assert.equal(w.fake.head(), before);
});
