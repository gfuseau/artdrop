// `artdrop list [words…] [--all]`: one request to the fake GitHub, for
// the Site's manifest: no commit, no deploy query.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { MANIFEST_FILE, SITE } from './fake-github.ts';
import { world, type World } from './helpers.ts';

// seedMany: n Artifacts zz001.. (newest last), one day apart.
function seedMany(w: World, n: number): void {
	for (let i = 1; i <= n; i++) {
		const day = String(i).padStart(2, '0');
		w.fake.seedArtifact(`zz${String(i).padStart(3, '0')}`, `<title>Page ${i}</title>`, { date: `2026-02-${day}T10:00:00Z` });
	}
}

// publishPage: an Artifact published by the CLI itself, so its title is the one
// the Publisher reads.
async function publishPage(w: World, name: string, html: string): Promise<void> {
	const page = join(w.dir, `${name}.html`);
	writeFileSync(page, html);
	const r = await w.run(['publish', page, name]);
	assert.equal(r.code, 0, r.stderr);
}

const lines = (stdout: string) => stdout.split('\n').filter((l) => l !== '');

test('list: one line per Artifact: slug · title · last updated', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('abc23456', '<title>Quarterly report</title>', { date: '2026-03-04T10:00:00Z' });
	const r = await w.run(['list']);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(lines(r.stdout), ['abc23456 · Quarterly report · 2026-03-04']);
});

test('list: newest first, and an update moves an Artifact to the top', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('aaaaaaa2', '<title>First</title>', { date: '2026-01-01T10:00:00Z' });
	w.fake.seedArtifact('bbbbbbb2', '<title>Second</title>', { date: '2026-02-01T10:00:00Z' });
	w.fake.seedArtifact('ccccccc2', '<title>Third</title>', { date: '2026-03-01T10:00:00Z' });
	let r = await w.run(['list']);
	assert.deepEqual(lines(r.stdout).map((l) => l.slice(0, 8)), ['ccccccc2', 'bbbbbbb2', 'aaaaaaa2']);
	w.fake.changeArtifact('update', 'aaaaaaa2', { 'index.html': '<title>First, revised</title>' }, { date: '2026-04-01T10:00:00Z' });
	r = await w.run(['list']);
	assert.equal(lines(r.stdout)[0], 'aaaaaaa2 · First, revised · 2026-04-01');
	assert.equal(lines(r.stdout)[1]?.slice(0, 8), 'ccccccc2');
});

test("list: with more than 20 Artifacts prints the 20 most recent and 'showing 20 of N'", async (t) => {
	const w = await world(t);
	seedMany(w, 25);
	const r = await w.run(['list']);
	assert.equal(r.code, 0, r.stderr);
	const out = lines(r.stdout);
	assert.equal(out.length, 21);
	assert.equal(out[20], 'showing 20 of 25');
	assert.match(out[0]!, /^zz025/);
	assert.doesNotMatch(r.stdout, /zz005/);
	assert.match(r.stdout, /zz006/);
});

test('list: exactly 20 Artifacts has no footer', async (t) => {
	const w = await world(t);
	seedMany(w, 20);
	const r = await w.run(['list']);
	assert.equal(lines(r.stdout).length, 20);
	assert.doesNotMatch(r.stdout, /showing/);
});

test('list --all: prints every Artifact, no footer', async (t) => {
	const w = await world(t);
	seedMany(w, 25);
	const r = await w.run(['list', '--all']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(lines(r.stdout).length, 25);
	assert.doesNotMatch(r.stdout, /showing/);
});

test('list <words>: only Artifacts whose slug or title match, ignoring case', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('aaaaaaa2', '<title>Budget Review</title>');
	w.fake.seedArtifact('bbbbbbb2', '<title>Holiday photos</title>');
	w.fake.seedArtifact('budget22', '<title>Misc</title>');
	let r = await w.run(['list', 'BUDGET']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(lines(r.stdout).length, 2);
	assert.match(r.stdout, /aaaaaaa2/);
	assert.match(r.stdout, /budget22/);
	assert.doesNotMatch(r.stdout, /bbbbbbb2/);
	r = await w.run(['list', 'holiday']);
	assert.deepEqual(lines(r.stdout).map((l) => l.slice(0, 8)), ['bbbbbbb2']);
});

test('list <several words>: every word must match', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('aaaaaaa2', '<title>Budget Review</title>');
	w.fake.seedArtifact('bbbbbbb2', '<title>Budget draft</title>');
	const r = await w.run(['list', 'budget', 'REVIEW']);
	assert.deepEqual(lines(r.stdout).map((l) => l.slice(0, 8)), ['aaaaaaa2']);
});

test('list <words>: the footer counts the matches, and --all lifts the cap', async (t) => {
	const w = await world(t);
	seedMany(w, 25);
	let r = await w.run(['list', 'page']);
	assert.equal(lines(r.stdout)[20], 'showing 20 of 25');
	r = await w.run(['list', 'page', '--all']);
	assert.equal(lines(r.stdout).length, 25);
	r = await w.run(['list', '--all', 'page', '5']);
	assert.equal(lines(r.stdout).length, 3);
});

test('list: an Artifact without a <title> is still listed, with a placeholder title', async (t) => {
	const w = await world(t);
	await publishPage(w, 'none', '<p>no title here</p>');
	await publishPage(w, 'blank', '<title>   </title>');
	const r = await w.run(['list']);
	assert.equal(lines(r.stdout).length, 2);
	assert.match(r.stdout, /^none · \(untitled\) · /m);
	assert.match(r.stdout, /^blank · \(untitled\) · /m);
});

test('list: reads <title> in any case, with attributes, across lines', async (t) => {
	const w = await world(t);
	await publishPage(w, 'spread', '<HEAD><TITLE lang=en>\n  Spread   over\n  lines </TITLE></HEAD><title>second</title>');
	const r = await w.run(['list']);
	assert.match(lines(r.stdout)[0]!, /^spread · Spread over lines · /);
});

test('list: only Artifacts, not Site files, Reserved or hidden folders', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('aaaaaaa2', '<title>Real</title>');
	for (const name of ['_private', '.hidden']) w.fake.commitFiles('site: more pages', { [`${SITE.artifactFolder}/${name}/index.html`]: '<title>x</title>' });
	const r = await w.run(['list']);
	assert.deepEqual(lines(r.stdout).map((l) => l.slice(0, 8)), ['aaaaaaa2']);
});

test('list: no Artifacts, or no match, says so and succeeds', async (t) => {
	const w = await world(t);
	let r = await w.run(['list']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stdout, /no Artifacts/);
	w.fake.seedArtifact('aaaaaaa2', '<title>Real</title>');
	r = await w.run(['list', 'nomatch']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stdout, /no Artifacts match/);
});

test('list: an unknown option is refused with the usage, asking GitHub nothing', async (t) => {
	const w = await world(t);
	const r = await w.run(['list', '--bogus']);
	assert.equal(r.code, 2);
	assert.match(r.stderr, /usage: artdrop list \[words\.\.\.\] \[--all\]/);
	assert.deepEqual(w.fake.requests, []);
});

test('list: exactly one request to GitHub (the manifest), no page downloaded, no commit and no deploy query', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('aaaaaaa2', '<title>Real</title>');
	const head = w.fake.head();
	const runs = w.fake.runs.length;
	w.fake.requests.length = 0;
	const r = await w.run(['list']);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(w.fake.requests.map((q) => `${q.method} ${q.path} ${q.status}`), [`GET /repos/${w.fake.owner}/${w.fake.repo}/contents/${MANIFEST_FILE} 200`]);
	assert.equal(w.fake.head(), head);
	assert.equal(w.fake.runs.length, runs);
});

test('list: reads the Site as it is now, including a change made from another machine', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('aaaaaaa2', '<title>Mine</title>');
	assert.match((await w.run(['list'])).stdout, /aaaaaaa2/);
	w.fake.seedArtifact('bbbbbbb2', '<title>Elsewhere</title>');
	assert.match((await w.run(['list'])).stdout, /bbbbbbb2/);
});

test('list: Artifacts changed at the same moment come in slug order', async (t) => {
	const w = await world(t);
	for (const slug of ['ccc', 'aaa', 'bbb']) w.fake.seedArtifact(slug, '<title>Same day</title>', { date: '2026-03-04T10:00:00Z' });
	const r = await w.run(['list']);
	assert.deepEqual(lines(r.stdout).map((l) => l.slice(0, 3)), ['aaa', 'bbb', 'ccc']);
});

test('list: an Artifact keeps its date after more than 100 later commits', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('oldest', '<title>Oldest</title>', { date: '2025-01-02T10:00:00Z' });
	w.fake.seedArtifact('older', '<title>Older</title>', { date: '2025-03-04T10:00:00Z' });
	for (let i = 0; i < 120; i++) w.fake.pushUnrelated();
	await publishPage(w, 'newest', '<title>Newest</title>');
	const r = await w.run(['list']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(lines(r.stdout)[0]!, /^newest · Newest · /);
	assert.deepEqual(lines(r.stdout).slice(1), ['older · Older · 2025-03-04', 'oldest · Oldest · 2025-01-02']);
});

test('list: a brand-new Site, with no manifest yet, has no Artifacts', async (t) => {
	const w = await world(t);
	assert.equal(w.fake.manifest(), undefined);
	const r = await w.run(['list']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stdout, 'no Artifacts yet\n');
	assert.equal(w.fake.requests.length, 2, 'the manifest, then the branch');
});

test("list: a repo the token can't see is a failure, not an empty Site", async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'noAccess' };
	const r = await w.run(['list']);
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /^artdrop: GitHub answered 404 /);
	assert.equal(w.fake.requests.length, 2);
});

test('the fake GitHub refuses GraphQL, so no command can pass its tests with it', async (t) => {
	const w = await world(t);
	const res = await fetch(`${w.fake.url}/graphql`, { method: 'POST', headers: { authorization: `Bearer ${w.fake.token}` }, body: '{"query":"{ viewer { login } }"}' });
	assert.equal(res.status, 400);
	assert.match(await res.text(), /GraphQL is refused/);
});
