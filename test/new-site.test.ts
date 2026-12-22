// `artdrop new-site <dir> <address>`: the Starter kit of a new Site, driven as a
// black box. test/package.smoke.ts checks that Cloudflare's CLI accepts it too.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runCli, type World, world } from './helpers.ts';

const ADDRESS = 'pages.your-name.workers.dev';

// filesOf: every file under a folder, by its path in it.
function filesOf(folder: string): Record<string, Buffer> {
	const paths = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(folder, f)).isFile());
	return Object.fromEntries(paths.map((f) => [f, readFileSync(join(folder, f))]));
}

const configIn = (folder: string) => JSON.parse(readFileSync(join(folder, 'site.config.json'), 'utf8'));

async function newSite(w: World): Promise<string> {
	const r = await w.run(['new-site', 'pages', ADDRESS]);
	assert.equal(r.code, 0, r.stderr);
	return r.lastLine;
}

test('new-site: with no Site and no token, it writes a folder whose path is the last line, and asks GitHub nothing', async (t) => {
	const w = await world(t);
	const r = await runCli(['new-site', 'pages', ADDRESS], w.cwd, { PATH: w.env.PATH!, HOME: join(w.dir, 'fresh-home') });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	assert.equal(r.lastLine, join(w.cwd, 'pages'));
	assert.equal(configIn(r.lastLine).linkBase, `https://${ADDRESS}`);
	assert.deepEqual(w.fake.requests, []);
});

test('new-site: once in a repository, the folder is a Site publish accepts, at Links of the address given', async (t) => {
	const w = await world(t);
	w.fake.commitFiles('New Site', filesOf(await newSite(w)));
	const status = await w.run(['status']);
	assert.equal(status.code, 0, status.stdout + status.stderr);
	const r = await w.run(['publish', w.makeHtml(), 'poster']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, `https://${ADDRESS}/poster/`);
});

test("new-site: the workflow the Site config names deploys the Artifact folder on a push to main, and the Site's pages keep search engines out", async (t) => {
	const w = await world(t);
	const folder = await newSite(w);
	const { deployWorkflow, artifactFolder } = configIn(folder);
	const workflow = readFileSync(join(folder, '.github', 'workflows', deployWorkflow), 'utf8');
	assert.match(workflow, /^on:\n {2}push:\n {4}branches: \[main\]\n/m);
	assert.match(workflow, /cf deploy "\$\(node -p 'require\("\.\/site\.config\.json"\)\.artifactFolder'\)"\n/);
	assert.match(readFileSync(join(folder, artifactFolder, '_headers'), 'utf8'), /^\/\*\n {2}X-Robots-Tag: noindex$/m);
	for (const page of ['index.html', '404.html', 'robots.txt']) assert.ok(existsSync(join(folder, artifactFolder, page)), page);
});

for (const given of [`https://${ADDRESS}`, `https://${ADDRESS}/`, ADDRESS.toUpperCase()]) {
	test(`new-site: the address '${given}' is taken as ${ADDRESS}`, async (t) => {
		const w = await world(t);
		const r = await w.run(['new-site', 'pages', given]);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(configIn(r.lastLine).linkBase, `https://${ADDRESS}`);
	});
}

for (const [given, why] of [
	['http://pages.example.com', /https/],
	['pages.example.com/blog', /without a path/],
	['pages.example.com:8080', /without a path/],
	['pages', /pages\.example\.com/],
	['-pages.example.com', /pages\.example\.com/],
	['192.168.1.20', /pages\.example\.com/],
	['pages.workers.dev', /<name>\.<your-subdomain>\.workers\.dev/],
	['a.b.your-name.workers.dev', /<name>\.<your-subdomain>\.workers\.dev/],
	['', /pages\.example\.com/],
] as const) {
	test(`new-site: the address '${given}' is refused with exit 2, and nothing is written`, async (t) => {
		const w = await world(t);
		const r = await w.run(['new-site', '--', 'pages', given]);
		assert.equal(r.code, 2, r.stderr);
		assert.match(r.stderr, why);
		assert.equal(r.stdout, '');
		assert.deepEqual(readdirSync(w.cwd), []);
	});
}

test('new-site: an empty folder name, an unset variable most likely, is refused with exit 2, and nothing is written', async (t) => {
	const w = await world(t);
	const r = await w.run(['new-site', '', ADDRESS]);
	assert.equal(r.code, 2, r.stderr);
	assert.match(r.stderr, /a folder has a name/);
	assert.deepEqual(readdirSync(w.cwd), []);
});

test('new-site: a folder that holds something is refused, untouched', async (t) => {
	const w = await world(t);
	mkdirSync(join(w.cwd, 'pages'));
	writeFileSync(join(w.cwd, 'pages', 'mine.txt'), 'mine');
	const r = await w.run(['new-site', 'pages', ADDRESS]);
	assert.equal(r.code, 1);
	assert.match(r.stderr, /not empty/);
	assert.deepEqual(readdirSync(join(w.cwd, 'pages')), ['mine.txt']);
});
