// The Site's manifest, `artifacts.json` at the root of its repo: every change
// to an Artifact updates it in the same commit.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MANIFEST_FILE, SITE_CONFIG_FILE } from './fake-github.ts';
import { SITE, world, type World } from './helpers.ts';

const OLD = '2026-01-01T10:00:00.000Z';

// timed: runs a command; `during` says whether an ISO 8601 date falls within the run.
async function timed(w: World, args: string[]) {
	const start = new Date().toISOString();
	const r = await w.run(args);
	const end = new Date().toISOString();
	return { r, during: (iso: string) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(iso) && start <= iso && iso <= end };
}

test("publish: the Artifact's title and date reach the manifest in the same commit as its files", async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('other', '<title>Other</title>', { date: OLD });
	const before = w.fake.head();
	const { r, during } = await timed(w, ['publish', w.makeHtml('page.html', 'Car sale'), 'car-sale']);
	assert.equal(r.code, 0, r.stderr);
	const head = w.fake.commit(w.fake.head());
	assert.deepEqual(head.parents, [before]);
	assert.deepEqual(w.fake.changedPaths(head.sha), [MANIFEST_FILE, `${SITE.artifactFolder}/car-sale/index.html`]);
	const { version, artifacts } = w.fake.manifest()!;
	assert.equal(version, 1);
	assert.deepEqual(artifacts.other, { title: 'Other', updated: OLD });
	assert.equal(artifacts['car-sale']?.title, 'Car sale');
	assert.ok(during(artifacts['car-sale'].updated), artifacts['car-sale'].updated);
});

test('update: the title and date in the manifest follow the new version, in the same commit', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale', '<title>Old title</title>', { date: OLD });
	w.fake.seedArtifact('other', '<title>Other</title>', { date: OLD });
	const before = w.fake.head();
	const { r, during } = await timed(w, ['update', 'car-sale', w.makeHtml('page.html', 'New title')]);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(w.fake.commit(w.fake.head()).parents, [before]);
	assert.deepEqual(w.fake.changedPaths(w.fake.head()), [MANIFEST_FILE, `${SITE.artifactFolder}/car-sale/index.html`]);
	const { artifacts } = w.fake.manifest()!;
	assert.deepEqual(Object.keys(artifacts), ['car-sale', 'other']);
	assert.equal(artifacts['car-sale']?.title, 'New title');
	assert.ok(during(artifacts['car-sale'].updated), artifacts['car-sale'].updated);
	assert.deepEqual(artifacts.other, { title: 'Other', updated: OLD });
});

test('update: when nothing changed, the manifest keeps the old date', async (t) => {
	const w = await world(t);
	const html = w.makeHtml('page.html', 'Same');
	w.fake.seedArtifact('car-sale', readFileSync(html, 'utf8'), { date: OLD });
	const before = w.fake.head();
	const r = await w.run(['update', 'car-sale', html]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(w.fake.head(), before);
	assert.deepEqual(w.fake.manifest()?.artifacts, { 'car-sale': { title: 'Same', updated: OLD } });
});

test('delete: the Artifact leaves the manifest in the same commit as its files', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	w.fake.seedArtifact('other', '<title>Other</title>', { date: OLD });
	const before = w.fake.head();
	const r = await w.run(['delete', 'car-sale']);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(w.fake.commit(w.fake.head()).parents, [before]);
	assert.deepEqual(w.fake.changedPaths(w.fake.head()), [MANIFEST_FILE, `${SITE.artifactFolder}/car-sale/index.html`]);
	assert.deepEqual(w.fake.manifest(), { version: 1, artifacts: { other: { title: 'Other', updated: OLD } } });
});

test('publish, update and delete: an Artifact another machine publishes meanwhile keeps its manifest entry', async (t) => {
	const w = await world(t);
	const page = w.makeHtml('page.html', 'Mine');
	const steps: [args: string[], theirs: string, slugs: string[]][] = [
		[['publish', page, 'mine'], 'theirs-1', ['mine', 'theirs-1']],
		[['update', 'mine', w.makeHtml('new.html', 'Mine, revised')], 'theirs-2', ['mine', 'theirs-1', 'theirs-2']],
		[['delete', 'mine'], 'theirs-3', ['theirs-1', 'theirs-2', 'theirs-3']],
	];
	for (const [args, theirs, slugs] of steps) {
		w.fake.changeMode = { kind: 'namedRace', name: theirs, html: `<title>${theirs}</title>` };
		const r = await w.run(args);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(w.fake.commit(w.fake.commit(w.fake.head()).parents[0]!).message, `publish: ${theirs}`, 'the race happened');
		const { artifacts } = w.fake.manifest()!;
		assert.deepEqual(Object.keys(artifacts), slugs);
		assert.equal(artifacts[theirs]?.title, theirs);
		assert.deepEqual(w.fake.artifactFolders(), slugs);
	}
});

test('publish: on a brand-new Site the first one creates the manifest, tab-indented, and list shows it', async (t) => {
	const w = await world(t);
	assert.equal(w.fake.manifest(), undefined);
	let r = await w.run(['publish', w.makeHtml('page.html', 'First "page"'), 'first']);
	assert.equal(r.code, 0, r.stderr);
	const { updated } = w.fake.manifest()!.artifacts.first!;
	const expected = `{\n\t"version": 1,\n\t"artifacts": {\n\t\t"first": {\n\t\t\t"title": "First \\"page\\"",\n\t\t\t"updated": "${updated}"\n\t\t}\n\t}\n}\n`;
	assert.equal(w.fake.readFile(MANIFEST_FILE)?.toString(), expected);
	r = await w.run(['list']);
	assert.equal(r.stdout, `first · First "page" · ${updated.slice(0, 10)} · https://a.example/first/\n`);
});

test('publish: the manifest lists slugs in order, all-digit and built-in names included', async (t) => {
	const w = await world(t);
	for (const name of ['constructor', '9', '10', '2abc']) assert.equal((await w.run(['publish', w.makeHtml(), name])).code, 0);
	const slugs = [...w.fake.readFile(MANIFEST_FILE)!.toString().matchAll(/^\t\t"(.+)": \{$/gm)].map((m) => m[1]);
	assert.deepEqual(slugs, ['10', '2abc', '9', 'constructor']);
	assert.equal((await w.run(['list'])).stdout.trim().split('\n').length, 4);
});

test('a Site with a nested Artifact folder: publish, list, update and delete all work', async (t) => {
	const w = await world(t);
	w.fake.commitFiles('site: move', { [SITE_CONFIG_FILE]: JSON.stringify({ ...SITE, artifactFolder: 'web/public/pages' }) });
	let r = await w.run(['publish', w.makeHtml('page.html', 'Deep'), 'deep']);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(w.fake.changedPaths(w.fake.head()), [MANIFEST_FILE, 'web/public/pages/deep/index.html']);
	r = await w.run(['list']);
	assert.match(r.stdout, /^deep · Deep · \d{4}-\d\d-\d\d · https:\/\/a\.example\/deep\/\n$/);
	r = await w.run(['update', 'deep', w.makeHtml('new.html', 'Deeper')]);
	assert.equal(r.code, 0, r.stderr);
	assert.match((await w.run(['list'])).stdout, /^deep · Deeper · /);
	r = await w.run(['delete', 'deep']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal((await w.run(['list'])).stdout, 'no Artifacts yet\n');
});

test('update and delete: an Artifact the manifest lacks can still be changed', async (t) => {
	const w = await world(t);
	for (const slug of ['one', 'two']) w.fake.commitFiles('by hand', { [`${SITE.artifactFolder}/${slug}/index.html`]: '<title>x</title>' });
	assert.equal((await w.run(['update', 'one', w.makeHtml('page.html', 'One')])).code, 0);
	assert.equal(w.fake.manifest()?.artifacts.one?.title, 'One');
	assert.equal((await w.run(['delete', 'two'])).code, 0);
	assert.deepEqual(Object.keys(w.fake.manifest()!.artifacts), ['one']);
	assert.deepEqual(w.fake.artifactFolders(), ['one']);
});

test('a manifest the Publisher cannot read is a failure that names it, and is never overwritten', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('car-sale');
	const page = w.makeHtml();
	const cases: [text: string, why: RegExp][] = [
		['{ "version": 1, "artifacts": {', /artifacts\.json is not valid JSON/],
		['[]', /artifacts\.json must be a JSON object/],
		['{ "version": 2, "artifacts": {} }', /artifacts\.json has version 2/],
		['{ "artifacts": {} }', /artifacts\.json has version \(none\)/],
		['{ "version": 1 }', /"artifacts" object/],
		['{ "version": 1, "artifacts": { "car-sale": { "updated": "2026-01-01" } } }', /'car-sale'.*"title"/],
		['{ "version": 1, "artifacts": { "car-sale": { "title": "x", "updated": "last week" } } }', /'car-sale'.*"updated"/],
	];
	for (const [text, why] of cases) {
		w.fake.commitFiles('by hand', { [MANIFEST_FILE]: text });
		const before = w.fake.head();
		for (const args of [['list'], ['publish', page, 'fresh'], ['update', 'car-sale', page], ['delete', 'car-sale']]) {
			const r = await w.run(args);
			assert.equal(r.code, 1, `${args[0]} with ${text}`);
			assert.equal(r.stdout, '');
			assert.match(r.stderr, why);
		}
		assert.equal(w.fake.head(), before);
	}
});
