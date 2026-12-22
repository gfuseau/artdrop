// Races, failures, unconfirmed deploys and the pace of uploads: the
// all-or-nothing and "done means live" guarantees, driven through `artdrop
// publish` against the fake GitHub's change and deploy modes.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENV } from '../src/config.ts';
import { MANIFEST_FILE, PROTECTED_MESSAGE, READ_ONLY_MESSAGE, SLOW_VIEWS, deployModes, type DeployModeName } from './fake-github.ts';
import { type CliResult, SITE, linkFor, publishedSlug, world, type World } from './helpers.ts';

// The bounds the spec sets, written out independently of the Publisher (as
// SLUG_REGEX is), so changing them in the core fails these tests.
const MOVE_RETRIES = 3; // a change whose branch moved under it is retried this many times
const SUPERSEDE_FOLLOWS = 5; // cancelled deploy runs followed to a newer one

const runOf = (w: World, sha: string) => w.fake.runs.find((x) => x.head_sha === sha);

const refUpdates = (w: World) => w.fake.requests.filter((q) => q.method === 'PATCH' && q.path.endsWith(`/git/refs/heads/${w.fake.branch}`));

// assertNothingPublished: main holds no Artifact and is where another
// machine left it.
function assertNothingPublished(w: World, head: string): void {
	assert.equal(w.fake.head(), head);
	assert.deepEqual(w.fake.artifactFolders(), []);
}

// The safe-retry advice every unconfirmed change ends with.
function assertUnconfirmed(r: CliResult, verb: string, link: string): void {
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '', 'nothing on stdout: the Link is printed there only once live');
	assert.ok(r.stderr.includes(`not confirmed live: ${link}`), r.stderr);
	assert.ok(r.stderr.includes(`Don't run ${verb} again`), r.stderr);
	assert.ok(r.stderr.includes(`re-run the newest ${SITE.deployWorkflow} run on main`), r.stderr);
	assert.ok(r.stderr.includes('never an older one'), r.stderr);
}

// --- The atomic change protocol ---------------------------------------------

test('publish: rebuilds on main when another machine moved it ahead, and still succeeds', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'lostRace', times: 1 };
	const r = await w.run(['publish', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	const slug = publishedSlug(w.fake);
	assert.equal(r.lastLine, linkFor(slug!));
	// our commit sits on top of the other machine's commit, touching only our Artifact and the manifest
	const head = w.fake.commit(w.fake.head());
	assert.equal(w.fake.commit(head.parents[0]!).message, 'another machine');
	assert.deepEqual(w.fake.changedPaths(head.sha), [MANIFEST_FILE, `${SITE.artifactFolder}/${slug}/index.html`]);
	assert.equal(refUpdates(w).length, 2);
});

test(`publish: retries up to ${MOVE_RETRIES} times while main keeps moving`, async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'lostRace', times: MOVE_RETRIES };
	const r = await w.run(['publish', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor(publishedSlug(w.fake)!));
	assert.equal(refUpdates(w).length, MOVE_RETRIES + 1);
});

test('publish: waits on the commit that finally landed, not the first one', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'lostRace', times: 1 };
	const r = await w.run(['publish', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	const asked = w.fake.requests.filter((q) => q.query.has('head_sha')).map((q) => q.query.get('head_sha'));
	assert.deepEqual([...new Set(asked)], [w.fake.head()]);
});

test('publish: after the retry limit it fails clearly and leaves nothing published', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'lostRace', times: MOVE_RETRIES + 5 };
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assert.notEqual(r.code, 0);
	assert.match(r.stderr, new RegExp(`gave up after ${MOVE_RETRIES} retries`));
	assert.match(r.stderr, /nothing was published/);
	assert.equal(r.stdout, '');
	assert.ok(!r.stderr.includes(SITE.linkBase), 'no Link named');
	assert.equal(refUpdates(w).length, MOVE_RETRIES + 1);
	// main is where the other machine left it, with no Artifact of ours
	assertNothingPublished(w, w.fake.head());
	assert.equal(w.fake.commit(w.fake.head()).message, 'another machine');
});

test('publish: two machines publishing the same Named Link: the loser fails and leaves nothing behind', async (t) => {
	const w = await world(t);
	const theirs = '<title>other machine</title>\n';
	w.fake.changeMode = { kind: 'namedRace', name: 'car-sale', html: theirs };
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /'car-sale' is already taken/);
	assert.ok(!r.stderr.includes(SITE.linkBase), 'no Link named');
	// exactly one winner: the other machine's commit is main's head, untouched
	const head = w.fake.commit(w.fake.head());
	assert.equal(head.message, 'publish: car-sale');
	assert.equal(w.fake.readFile(`${SITE.artifactFolder}/car-sale/index.html`)?.toString(), theirs);
	assert.deepEqual(w.fake.artifactFolders(), ['car-sale']);
});

test('publish: a random slug taken meanwhile by another machine is regenerated on retry', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'namedRace', name: 'raced222', html: '<title>other machine</title>\n' };
	const r = await w.run(['publish', w.makeHtml()], { env: { [ENV.testSlugs]: 'raced222 fresh333' } });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('fresh333'));
	assert.equal(w.fake.readFile(`${SITE.artifactFolder}/raced222/index.html`)?.toString(), '<title>other machine</title>\n');
});

test('publish: a token GitHub refuses is shown as GitHub said it, not retried, nothing published', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	w.fake.changeMode = { kind: 'authFailure', as: 'bad-credentials' };
	const r = await w.run(['publish', w.makeHtml()]);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /401.*Bad credentials/);
	assert.doesNotMatch(r.stderr, /gave up|retr/);
	assert.equal(w.fake.requests.length, 1, 'one request, not retried');
	assertNothingPublished(w, before);
});

test('publish: a write GitHub forbids is shown as GitHub said it, not retried, nothing published', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	w.fake.changeMode = { kind: 'authFailure', as: 'read-only' };
	const r = await w.run(['publish', w.makeHtml()]);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.ok(r.stderr.includes(`403`) && r.stderr.includes(READ_ONLY_MESSAGE), r.stderr);
	assert.doesNotMatch(r.stderr, /gave up|retr/);
	// one attempt: main read once, then only its two uploads (the page and the
	// manifest, side by side) refused
	assert.equal(w.fake.requests.filter((q) => q.path.endsWith(`/git/ref/heads/${w.fake.branch}`)).length, 1, 'not retried');
	const writes = w.fake.requests.filter((q) => q.method !== 'GET');
	assert.ok(writes.length >= 1 && writes.length <= 2, `${writes.length} writes`);
	for (const q of writes) assert.ok(q.path.endsWith('/git/blobs') && q.status === 403, `${q.method} ${q.path} ${q.status}`);
	assertNothingPublished(w, before);
});

test('publish: a ref update refused for another reason than a race is shown as GitHub said it, not retried', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	w.fake.changeMode = { kind: 'protected' };
	const r = await w.run(['publish', w.makeHtml()]);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.ok(r.stderr.includes('422') && r.stderr.includes(PROTECTED_MESSAGE), r.stderr);
	assert.doesNotMatch(r.stderr, /gave up|retr|not confirmed/);
	assert.equal(refUpdates(w).length, 1, 'not retried');
	assertNothingPublished(w, before);
});

for (const answer of ['drop', '502'] as const) {
	test(`publish: a ref update that lands but answers with an error (${answer}) is kept, and the Link named as not confirmed live`, async (t) => {
		const w = await world(t);
		w.fake.changeMode = { kind: 'landsButErrors', answer };
		const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
		assertUnconfirmed(r, 'publish', linkFor('car-sale'));
		assert.equal(w.fake.commit(w.fake.head()).message, 'publish: car-sale');
		assert.equal(refUpdates(w).length, 1, 'not retried');
	});
}

test('publish: a ref update that lands, answers an error, and is pushed on top of is still found on main', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'landsButErrors', answer: '502', pushOnTop: true };
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assertUnconfirmed(r, 'publish', linkFor('car-sale'));
	assert.equal(w.fake.commit(w.fake.head()).message, 'another machine');
	assert.ok(w.fake.readFile(`${SITE.artifactFolder}/car-sale/index.html`));
	assert.equal(refUpdates(w).length, 1, 'not retried');
});

test("publish: a ref update that answers an error, when main can't then be compared, says to check main before running it again", async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'landsButErrors', answer: '502', compareFails: true };
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assert.notEqual(r.code, 0);
	assert.equal(r.stdout, '');
	assert.ok(r.stderr.includes("could not read main back to see whether 'publish: car-sale' landed"), r.stderr);
	assert.ok(r.stderr.includes('check main before running publish again'), r.stderr);
	assert.doesNotMatch(r.stderr, /not confirmed live|gave up/);
	assert.equal(refUpdates(w).length, 1, 'not retried');
});

// --- The deploy wait --------------------------------------------------------

test('publish: waits for a slow deploy run, then prints the Link', async (t) => {
	const w = await world(t);
	w.fake.deployMode = 'slow';
	const r = await w.run(['publish', w.makeHtml()]);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor(publishedSlug(w.fake)!));
	const run = runOf(w, w.fake.head());
	assert.equal(run?.conclusion, 'success');
	assert.ok(run!.views > SLOW_VIEWS, 'looked until it completed');
});

test('publish: a failed deploy names the run, the unconfirmed Link and the safe retry, on stderr only', async (t) => {
	const w = await world(t);
	w.fake.deployMode = 'failure';
	const r = await w.run(['publish', w.makeHtml()]);
	const slug = publishedSlug(w.fake);
	assert.ok(slug, 'the commit is on main');
	assertUnconfirmed(r, 'publish', linkFor(slug));
	assert.ok(r.stderr.includes(`${w.fake.webUrl}/actions/runs/${runOf(w, w.fake.head())!.id}`), r.stderr);
	assert.match(r.stderr, /failure/);
});

test('publish: a run cancelled by a newer push is followed to the newer run containing the commit', async (t) => {
	const w = await world(t);
	w.fake.deployMode = 'superseded';
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('car-sale'));
	assert.equal(w.fake.supersedes, 1);
	const [ours, newer] = w.fake.runs.slice(-2);
	assert.equal(ours?.conclusion, 'cancelled');
	assert.equal(newer?.conclusion, 'success');
	assert.equal(newer?.head_sha, w.fake.head());
});

test(`publish: a run cancelled again and again is followed at most ${SUPERSEDE_FOLLOWS} times, then unconfirmed`, { timeout: 30_000 }, async (t) => {
	const w = await world(t);
	w.fake.deployMode = 'supersededForever';
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assertUnconfirmed(r, 'publish', linkFor('car-sale'));
	assert.match(r.stderr, /cancelled/);
	// the first run and SUPERSEDE_FOLLOWS newer ones were waited on, no more
	assert.equal(w.fake.runs.filter((x) => x.views > 0).length, SUPERSEDE_FOLLOWS + 1);
});

test('publish: a cancelled run with no newer run containing the commit is unconfirmed, naming the run', async (t) => {
	const w = await world(t);
	w.fake.deployMode = 'cancelled';
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assertUnconfirmed(r, 'publish', linkFor('car-sale'));
	assert.ok(r.stderr.includes(`${w.fake.webUrl}/actions/runs/${w.fake.runs.at(-1)!.id}`), r.stderr);
});

test('publish: a cancelled run is not followed to a newer run of an older commit', async (t) => {
	// Someone re-ran an older deploy run meanwhile: it is newer, but deploys a
	// Site without the change, so it confirms nothing.
	const w = await world(t);
	w.fake.deployMode = 'cancelledByOldRerun';
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assertUnconfirmed(r, 'publish', linkFor('car-sale'));
	const rerun = w.fake.runs.at(-1)!;
	assert.notEqual(rerun.head_sha, w.fake.head());
	assert.equal(rerun.views, 0, 'the older commit\'s run was not waited on');
});

test('publish: no deploy run for the commit fails with no Link on stdout, naming it and where to look on stderr', async (t) => {
	const w = await world(t);
	w.fake.deployMode = 'norun';
	const r = await w.run(['publish', w.makeHtml(), 'car-sale']);
	assertUnconfirmed(r, 'publish', linkFor('car-sale'));
	assert.match(r.stderr, /no deploy run appeared/);
	// the Actions URL comes from GitHub's answer, not the Publisher
	assert.ok(r.stderr.includes(`${w.fake.webUrl}/actions`), r.stderr);
	assert.equal(w.fake.commit(w.fake.head()).message, 'publish: car-sale');
});

test('publish: a deploy run still running when the wait budget runs out is unconfirmed, naming the run', async (t) => {
	const w = await world(t);
	w.fake.deployMode = 'stuck';
	const r = await w.run(['publish', w.makeHtml(), 'car-sale'], { env: { [ENV.runWaitPolls]: '4' } });
	assertUnconfirmed(r, 'publish', linkFor('car-sale'));
	assert.match(r.stderr, /gave up waiting for the deploy run/);
	const run = runOf(w, w.fake.head())!;
	assert.ok(r.stderr.includes(`${w.fake.webUrl}/actions/runs/${run.id}`), r.stderr);
	assert.equal(run.views, 4);
});

test('publish: in every deploy mode, only the deploy workflow named in the Site config is asked about', async (t) => {
	for (const mode of Object.keys(deployModes) as DeployModeName[]) {
		const w = await world(t);
		w.fake.deployMode = mode;
		await w.run(['publish', w.makeHtml()]);
		const workflows = w.fake.requests.map((q) => q.path.match(/\/actions\/workflows\/([^/]+)\//)?.[1]).filter(Boolean);
		assert.ok(workflows.length > 0, mode);
		assert.deepEqual([...new Set(workflows)], [SITE.deployWorkflow], mode);
		// every other Actions call is about a run of that workflow
		for (const q of w.fake.requests.filter((x) => x.path.includes('/actions/runs/'))) {
			const id = Number(q.path.split('/').at(-1));
			assert.ok(w.fake.runs.some((x) => x.id === id), `${mode}: ${q.path}`);
		}
	}
});

// --- Uploads ---------------------------------------------------------------

test('publish and update: a folder of many files is uploaded 8 at a time, every file intact', async (t) => {
	const w = await world(t);
	w.fake.uploadDelayMs = 200;
	const folder = w.makeFolder();
	for (const args of [['publish', folder, 'many'], ['update', 'many', folder]]) {
		const contents = Array.from({ length: 20 }, (_, i) => `${args[0]} ${i}\n`);
		contents.forEach((content, i) => writeFileSync(join(folder, `file-${i}.txt`), content));
		w.fake.peakUploads = 0;
		const r = await w.run(args);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(w.fake.peakUploads, 8, args[0]);
		contents.forEach((content, i) => assert.equal(w.fake.readFile(`${SITE.artifactFolder}/many/file-${i}.txt`)?.toString(), content));
	}
});
