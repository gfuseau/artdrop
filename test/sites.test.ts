// Several Sites on one machine: where they are configured, which one a command
// targets (--site, else ARTDROP_SITE, else the default Site), and that a
// command reaches no other. Each Site is a repo of its own on the fake GitHub.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { configFolder, ENV, saveSites } from '../src/config.ts';
import { addPublicSite, PUBLIC_LINK_BASE, publishedSlug, siteOf, type World, world } from './helpers.ts';

// Every command that targets a Site, on an Artifact 'poster' both Sites have.
const COMMANDS: [name: string, args: (w: World) => string[]][] = [
	['publish', (w) => ['publish', w.makeHtml()]],
	['update', (w) => ['update', 'poster', w.makeHtml()]],
	['get', (w) => ['get', 'poster', join(w.dir, 'copy')]],
	['delete', (w) => ['delete', 'poster']],
	['list', () => ['list']],
];

for (const [name, args] of COMMANDS) {
	test(`${name}: --site picks the Site, and no other Site's repo is asked anything`, async (t) => {
		const w = await world(t);
		const repo = addPublicSite(w);
		w.fake.seedArtifact('poster');
		repo.seedArtifact('poster');
		const before = w.fake.head();
		const r = await w.run([...args(w), '--site', 'public']);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(w.fake.head(), before);
		assert.deepEqual(w.fake.requestsTo(w.fake), []);
		assert.ok(w.fake.requests.length > 0);
		if (name === 'list') assert.ok(r.lastLine.endsWith(` · ${PUBLIC_LINK_BASE}/poster/`), r.lastLine);
		else if (name === 'delete') assert.equal(r.lastLine, `deleted poster: ${PUBLIC_LINK_BASE}/poster/ no longer works`);
		else if (name !== 'get') assert.ok(r.lastLine.startsWith(`${PUBLIC_LINK_BASE}/`), r.lastLine);
	});

	test(`${name}: an unknown Site is named, exits 2, points at artdrop setup and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const r = await w.run([...args(w), '--site', 'nope']);
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /^artdrop: .*'nope'.*--site/);
		assert.match(r.stderr, /artdrop setup/);
		assert.deepEqual(w.fake.requests, []);
	});

	test(`${name}: with no Site configured, it exits 2, points at artdrop setup and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const r = await w.run(args(w), { env: { XDG_CONFIG_HOME: join(w.dir, 'empty-config') } });
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /^artdrop: no Site .*artdrop setup/);
		assert.deepEqual(w.fake.requests, []);
	});
}

// What stops a command before it looks at its input.
const NO_TARGET: [what: string, args: string[], env: (w: World) => Record<string, string>, says: RegExp][] = [
	['no Site configured', [], (w) => ({ XDG_CONFIG_HOME: join(w.dir, 'empty-config') }), /^artdrop: no Site configured/],
	['an unknown Site', ['--site', 'nope'], () => ({}), /^artdrop: unknown Site 'nope'/],
	['a malformed ARTDROP_POLL_SECS', [], () => ({ ARTDROP_POLL_SECS: 'soon' }), /^artdrop: ARTDROP_POLL_SECS must be/],
	['a malformed ARTDROP_TEST_KEYRING', [], () => ({ ARTDROP_TEST_KEYRING: 'maybe' }), /^artdrop: ARTDROP_TEST_KEYRING must be/],
];
for (const [what, args, env, says] of NO_TARGET) {
	test(`publish and update: with ${what}, a bad input changes nothing: that comes first and exits 2`, async (t) => {
		const w = await world(t);
		// The first reads an empty stdin, which is refused too.
		for (const command of [['publish', '-'], ['publish', 'missing.html'], ['update', 'poster', 'missing.html']]) {
			const r = await w.run([...command, ...args], { env: env(w) });
			assert.equal(r.code, 2, r.stderr);
			assert.equal(r.stdout, '');
			assert.match(r.stderr, says);
		}
		assert.deepEqual(w.fake.requests, []);
	});
}

test('sites: without --site or ARTDROP_SITE, a command targets the default Site', async (t) => {
	const w = await world(t);
	const repo = addPublicSite(w);
	assert.equal((await w.run(['publish', w.makeHtml()])).code, 0);
	assert.ok(publishedSlug(w.fake));
	assert.deepEqual(w.fake.requestsTo(repo), []);
});

test('sites: ARTDROP_SITE beats the default Site, and --site beats ARTDROP_SITE', async (t) => {
	const w = await world(t);
	const repo = addPublicSite(w);
	// Written out, not read from ENV, so a changed name fails here.
	const env = { ARTDROP_SITE: 'public' };
	const byEnv = await w.run(['publish', w.makeHtml()], { env });
	assert.equal(byEnv.code, 0, byEnv.stderr);
	assert.equal(byEnv.lastLine, `${PUBLIC_LINK_BASE}/${publishedSlug(repo)}/`);
	assert.deepEqual(w.fake.requestsTo(w.fake), []);

	const asked = w.fake.requestsTo(repo).length;
	const byFlag = await w.run(['publish', w.makeHtml(), '--site', 'main'], { env });
	assert.equal(byFlag.code, 0, byFlag.stderr);
	assert.ok(publishedSlug(w.fake));
	assert.equal(w.fake.requestsTo(repo).length, asked);
});

test('sites: an empty --site is refused, never read as the default Site', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', w.makeHtml(), '--site', '']);
	assert.equal(r.code, 2);
	assert.match(r.stderr, /unknown Site ''/);
	assert.deepEqual(w.fake.requests, []);
});

test('sites: an unknown Site in ARTDROP_SITE is named with the variable and exits 2', async (t) => {
	const w = await world(t);
	// A name every JavaScript object answers to is no Site either.
	const r = await w.run(['list'], { env: { [ENV.site]: 'constructor' } });
	assert.equal(r.code, 2);
	assert.match(r.stderr, /'constructor'.*ARTDROP_SITE.*artdrop setup/);
	assert.deepEqual(w.fake.requests, []);
});

test('sites: with Sites but no default, a command that names none exits 2 and lists them', async (t) => {
	const w = await world(t);
	saveSites({ sites: { main: siteOf(w.fake) } }, w.env);
	const r = await w.run(['list']);
	assert.equal(r.code, 2);
	assert.match(r.stderr, /no default Site.*main.*artdrop setup/);
	assert.deepEqual(w.fake.requests, []);
	assert.equal((await w.run(['list', '--site', 'main'])).code, 0);
});

test('sites: a change lands on the branch the Site names, whatever characters it has', async (t) => {
	const w = await world(t);
	const repo = addPublicSite(w, { branch: 'publish/site#1' });
	const before = repo.head();
	const r = await w.run(['publish', w.makeHtml(), 'poster', '--site', 'public']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(repo.commit(repo.head()).parents[0], before);
	assert.equal(publishedSlug(repo), 'poster');
});

test('sites: with no config, a command leaves no folder behind', async (t) => {
	const w = await world(t);
	const xdg = join(w.dir, 'empty-config');
	for (const args of [['list'], ['status']]) {
		assert.equal((await w.run(args, { env: { XDG_CONFIG_HOME: xdg } })).code, 2);
		assert.ok(!existsSync(xdg));
	}
});

test('sites: a config file that is a symlink stays one, and setup changes the file it leads to', async (t) => {
	const w = await world(t);
	const kept = join(w.dir, 'kept.json');
	writeFileSync(kept, configText(w));
	const xdg = join(w.dir, 'linked');
	const file = join(xdg, 'artdrop', 'config.json');
	mkdirSync(join(xdg, 'artdrop'), { recursive: true });
	symlinkSync(kept, file);
	const r = await w.run(['setup', '--site', 'second', '--repo', `${w.fake.owner}/${w.fake.repo}`], { env: { XDG_CONFIG_HOME: xdg } });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.ok(lstatSync(file).isSymbolicLink());
	assert.deepEqual(Object.keys(JSON.parse(readFileSync(kept, 'utf8')).sites), ['blog', 'second']);
});

test('sites: a config symlink whose file does not exist yet stays one, and setup makes the file', async (t) => {
	const w = await world(t);
	const xdg = join(w.dir, 'linked');
	const file = join(xdg, 'artdrop', 'config.json');
	mkdirSync(join(xdg, 'artdrop'), { recursive: true });
	symlinkSync('../../dotfiles/artdrop.json', file);
	const r = await w.run(['setup', '--site', 'blog', '--repo', `${w.fake.owner}/${w.fake.repo}`], { env: { XDG_CONFIG_HOME: xdg } });
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.ok(lstatSync(file).isSymbolicLink());
	assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(w.dir, 'dotfiles', 'artdrop.json'), 'utf8')).sites), ['blog']);
});

test('sites: a config only its user can read stays so after setup', { skip: process.platform === 'win32' }, async (t) => {
	const w = await world(t);
	const file = join(configFolder(w.env), 'config.json');
	chmodSync(file, 0o600);
	const r = await w.run(['setup', '--site', 'second', '--repo', `${w.fake.owner}/${w.fake.repo}`]);
	assert.equal(r.code, 0, r.stdout + r.stderr);
	assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('sites: a config saved by an editor that adds a byte order mark is read', async (t) => {
	const w = await world(t);
	writeFileSync(join(configFolder(w.env), 'config.json'), `\uFEFF${configText(w)}`);
	const r = await w.run(['list']);
	assert.equal(r.code, 0, r.stderr);
});

// The config file as it is on disk, written out: what a user may read or edit.
function configText(w: World): string {
	return JSON.stringify({ default: 'blog', sites: { blog: { owner: w.fake.owner, repo: w.fake.repo, branch: 'main' } } });
}

test('sites: the config is read from artdrop/config.json under XDG_CONFIG_HOME when that is set', async (t) => {
	const w = await world(t);
	const xdg = join(w.dir, 'xdg');
	mkdirSync(join(xdg, 'artdrop'), { recursive: true });
	writeFileSync(join(xdg, 'artdrop', 'config.json'), configText(w));
	const r = await w.run(['list', '--site', 'blog'], { env: { XDG_CONFIG_HOME: xdg } });
	assert.equal(r.code, 0, r.stderr);
	// The Site configured under HOME is not seen.
	assert.equal((await w.run(['list', '--site', 'main'], { env: { XDG_CONFIG_HOME: xdg } })).code, 2);
});

test('sites: on Linux the config is ~/.config/artdrop/config.json by default', { skip: process.platform !== 'linux' }, async (t) => {
	const w = await world(t);
	writeFileSync(join(w.home, '.config', 'artdrop', 'config.json'), configText(w));
	const r = await w.run(['list', '--site', 'blog']);
	assert.equal(r.code, 0, r.stderr);
});

test('sites: running a command never changes the config', async (t) => {
	const w = await world(t);
	const file = join(configFolder(w.env), 'config.json');
	const before = readFileSync(file, 'utf8');
	assert.equal((await w.run(['publish', w.makeHtml()])).code, 0);
	assert.equal(readFileSync(file, 'utf8'), before);
});

const TARGET = { owner: 'your-name', repo: 'your-site', branch: 'main' };
for (const [what, text, says = /can't read|malformed/] of [
	['is not JSON', '{ nope'],
	['is a list', '[]'],
	['is null', 'null'],
	['has no sites', '{ "default": "main" }', /no Site configured/],
	['has a Site without a repo', JSON.stringify({ default: 'main', sites: { main: { owner: 'your-name', branch: 'main' } } })],
	['has a repo that is a path', JSON.stringify({ default: 'main', sites: { main: { ...TARGET, repo: '../other' } } })],
	['has an empty branch', JSON.stringify({ default: 'main', sites: { main: { ...TARGET, branch: '' } } })],
	['has a malformed Site name', JSON.stringify({ default: 'main', sites: { main: TARGET, 'My Site': TARGET } })],
	['has a default that is not a name', JSON.stringify({ default: 1, sites: { main: TARGET } })],
] as [string, string, RegExp?][]) {
	test(`sites: a config file that ${what} is named, exits 2 and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const file = join(configFolder(w.env), 'config.json');
		writeFileSync(file, text);
		const r = await w.run(['list']);
		assert.equal(r.code, 2, r.stderr);
		assert.equal(r.stdout, '');
		assert.ok(r.stderr.includes(file), r.stderr);
		assert.match(r.stderr, says);
		assert.deepEqual(w.fake.requests, []);
		assert.equal(readFileSync(file, 'utf8'), text);
	});
}
