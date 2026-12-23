// `artdrop status`: for each configured Site, where its token comes from, what
// that token can do on GitHub, and whether the repository is public. It
// publishes nothing: its one write is a blob no commit holds.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { configFolder, ENV, saveSites } from '../src/config.ts';
import type { ChangeMode } from './fake-github.ts';
import { addPublicSite, NO_ENV_TOKEN, siteOf, withKeyring, world, writeTokenFile } from './helpers.ts';

// The steps of a report, in order, for the fake's default repo.
const STEPS = ['read the repository', 'read the branch main', 'read site.config.json', 'list the runs of site.yml', 'write a blob'];

// outcomes: each step of a one-Site report as 'ok', 'FAIL' or 'skip'.
function outcomes(stdout: string): string[] {
	return [...stdout.matchAll(/^  (ok|FAIL|skip) /gm)].map((m) => m[1]!);
}

test('status: a good token passes every check, the report says where it came from, and nothing moves', async (t) => {
	const w = await world(t);
	const before = w.fake.head();
	const r = await w.run(['status']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	assert.match(r.stdout, /^main \(default\): your-name\/your-site, branch main$/m);
	assert.match(r.stdout, /token from the ARTDROP_GITHUB_TOKEN environment variable/);
	assert.match(r.stdout, /read the repository: private/);
	assert.match(r.stdout, /read site\.config\.json: https:\/\/a\.example$/m);
	let from = 0;
	for (const step of STEPS) {
		const at = r.stdout.indexOf(`  ok    ${step}`, from);
		assert.ok(at >= from, `${step} in order in:\n${r.stdout}`);
		from = at;
	}
	assert.ok(!r.stdout.includes(w.fake.token));
	assert.equal(w.fake.head(), before);
	const writes = w.fake.requests.filter((q) => q.method !== 'GET').map((q) => `${q.method} ${q.path}`);
	assert.deepEqual(writes, ['POST /repos/your-name/your-site/git/blobs']);
});

// What each problem fails, and what the report says to fix.
const PROBLEMS: [name: string, mode: ChangeMode, outcomes: string[], says: RegExp[]][] = [
	['an invalid or expired token', { kind: 'authFailure', as: 'bad-credentials' }, ['ok', 'FAIL', 'skip', 'skip', 'skip', 'skip'], [/Bad credentials/, /invalid, revoked or expired/, /artdrop setup/]],
	['a token without access to the repository', { kind: 'noAccess' }, ['ok', 'FAIL', 'skip', 'skip', 'skip', 'skip'], [/no repository your-name\/your-site, or the token has no access to it/]],
	['a token without Contents', { kind: 'noContents' }, ['ok', 'ok', 'FAIL', 'skip', 'skip', 'FAIL'], [/FAIL  read the branch main[^]*missing permission: Contents: Read on your-name\/your-site$/m, /FAIL  write a blob[^]*missing permission: Contents: Read and write on your-name\/your-site$/m]],
	['a token without Actions', { kind: 'noActions' }, ['ok', 'ok', 'ok', 'ok', 'FAIL', 'ok'], [/FAIL  list the runs of site\.yml[^]*missing permission: Actions: Read on your-name\/your-site$/m]],
	['a read-only token', { kind: 'authFailure', as: 'read-only' }, ['ok', 'ok', 'ok', 'ok', 'ok', 'FAIL'], [/FAIL  write a blob[^]*missing permission: Contents: Read and write on your-name\/your-site$/m]],
];
for (const [name, mode, expected, says] of PROBLEMS) {
	test(`status: ${name} fails the checks it can't pass, names what to fix and exits 1`, async (t) => {
		const w = await world(t);
		w.fake.changeMode = mode;
		const before = w.fake.head();
		const r = await w.run(['status']);
		assert.equal(r.code, 1);
		assert.deepEqual(outcomes(r.stdout), expected, r.stdout);
		for (const what of says) assert.match(r.stdout, what);
		assert.equal(r.stderr, "artdrop: a check failed for the Site 'main'\n");
		assert.equal(w.fake.head(), before);
	});
}

test('status: a missing branch is named', async (t) => {
	const w = await world(t);
	saveSites({ default: 'main', sites: { main: { ...siteOf(w.fake), branch: 'nope' } } }, w.env);
	const r = await w.run(['status']);
	assert.equal(r.code, 1);
	assert.match(r.stdout, /FAIL  read the branch nope[^]*no branch 'nope', or missing permission: Contents: Read on your-name\/your-site$/m);
});

test('status: a repository without site.config.json is no working Site, and its write check still runs', async (t) => {
	const w = await world(t);
	w.fake.commitFiles('drop the Site config', { 'site.config.json': null });
	const r = await w.run(['status']);
	assert.equal(r.code, 1);
	assert.deepEqual(outcomes(r.stdout), ['ok', 'ok', 'ok', 'FAIL', 'skip', 'ok']);
	assert.match(r.stdout, /^  FAIL  read site\.config\.json$/m);
	assert.doesNotMatch(r.stdout, /https:\/\//);
	assert.match(r.stdout, /no site\.config\.json at the root of your-name\/your-site@main/);
	assert.doesNotMatch(r.stdout, /missing permission/);
});

test('status: a deploy workflow the repository lacks is named', async (t) => {
	const w = await world(t);
	w.fake.commitFiles('another workflow', { 'site.config.json': JSON.stringify({ ...w.fake.site, deployWorkflow: 'gone.yml' }) });
	const r = await w.run(['status']);
	assert.equal(r.code, 1);
	assert.match(r.stdout, /FAIL  list the runs of gone\.yml[^]*no workflow gone\.yml, or missing permission: Actions: Read on your-name\/your-site$/m);
});

test('status: with no token anywhere, it says where to put one, asks GitHub nothing and exits 1', async (t) => {
	const w = await world(t);
	const r = await w.run(['status'], { env: NO_ENV_TOKEN });
	assert.equal(r.code, 1);
	assert.deepEqual(outcomes(r.stdout), ['FAIL', 'skip', 'skip', 'skip', 'skip', 'skip']);
	assert.match(r.stdout, /no GitHub token for the Site 'main'.*artdrop setup/);
	assert.deepEqual(w.fake.requests, []);
});

test('status: without --site it checks every Site with its own token, and one failing stops no other', async (t) => {
	const w = await world(t);
	const repo = addPublicSite(w, { token: 'public-token-for-tests' });
	w.fake.changeMode = { kind: 'noActions' };
	const keyring = withKeyring(w, { 'site:main': w.fake.token });
	const file = writeTokenFile(w, 'site-public', repo.token);
	const r = await w.run(['status'], { env: { ...NO_ENV_TOKEN, ...keyring } });
	assert.equal(r.code, 1);
	const [main, other] = r.stdout.split('\n\n');
	assert.match(main!, /^main \(default\): /);
	assert.match(main!, /read site\.config\.json: https:\/\/a\.example$/m);
	assert.match(main!, /token from the OS keyring \(artdrop, site:main\)/);
	assert.match(main!, /FAIL/);
	assert.match(other!, /^public: your-org\/public-site, branch live$/m);
	assert.match(other!, /read site\.config\.json: https:\/\/public\.example$/m);
	assert.ok(other!.includes(`token from the file ${file}`), other);
	assert.deepEqual(outcomes(other!), ['ok', 'ok', 'ok', 'ok', 'ok', 'ok']);
	assert.match(r.stderr, /a check failed for the Site 'main'$/m);
});

test('status: --site, else ARTDROP_SITE, picks one Site and asks nothing of the others', async (t) => {
	const w = await world(t);
	const repo = addPublicSite(w, { token: 'public-token-for-tests' });
	const byEnv = await w.run(['status'], { env: { ARTDROP_SITE: 'public', [ENV.token]: repo.token } });
	assert.equal(byEnv.code, 0, byEnv.stdout);
	assert.deepEqual(w.fake.requestsTo(w.fake), []);
	const asked = w.fake.requestsTo(repo).length;
	const byFlag = await w.run(['status', '--site', 'main'], { env: { ARTDROP_SITE: 'public' } });
	assert.equal(byFlag.code, 0, byFlag.stdout);
	assert.equal(w.fake.requestsTo(repo).length, asked);
});

test('status: an unknown Site, or none configured, exits 2, points at artdrop setup and asks GitHub nothing', async (t) => {
	const w = await world(t);
	for (const [args, env] of [
		[['--site', 'nope'], {}],
		[[], { XDG_CONFIG_HOME: join(w.dir, 'empty-config') }],
	] as [string[], Record<string, string>][]) {
		const r = await w.run(['status', ...args], { env });
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /artdrop setup/);
	}
	assert.deepEqual(w.fake.requests, []);
});

test('status: a public repository gets a notice that its Links can be found on GitHub; a private one gets none', async (t) => {
	const w = await world(t);
	const repo = addPublicSite(w, { token: 'public-token-for-tests' });
	const env = { [ENV.token]: repo.token };
	const r = await w.run(['status', '--site', 'public'], { env });
	assert.equal(r.code, 0, r.stdout);
	assert.match(r.stdout, /read the repository: public/);
	assert.match(r.stderr, /^artdrop: .*'public'.*public repository.*noindex.*Links.*GitHub.*not.*Unlisted/);
	const main = await w.run(['status', '--site', 'main']);
	assert.equal(main.stderr, '');
});

test('publish, update and delete work on a public repository without the notice', async (t) => {
	const w = await world(t);
	const repo = addPublicSite(w, { token: 'public-token-for-tests' });
	const env = { [ENV.token]: repo.token, ARTDROP_SITE: 'public' };
	const page = w.makeHtml();
	for (const args of [['publish', page, 'poster'], ['update', 'poster', w.makeHtml('page.html', 'Changed')], ['delete', 'poster']]) {
		const r = await w.run(args, { env });
		assert.equal(r.code, 0, r.stderr);
		assert.doesNotMatch(r.stdout + r.stderr, /public repository|Unlisted/);
	}
});

test('status: it changes nothing in the config', async (t) => {
	const w = await world(t);
	const file = join(configFolder(w.env), 'config.json');
	const before = readFileSync(file, 'utf8');
	assert.equal((await w.run(['status'])).code, 0);
	assert.equal(readFileSync(file, 'utf8'), before);
});

test('status: the agent skill in ~/.agents/skills/artdrop is up to date once installed, and out of date once a file of it differs or is gone, which skill install repairs', async (t) => {
	const w = await world(t);
	const folder = join(w.home, '.agents', 'skills', 'artdrop');
	const missing = await w.run(['status']);
	assert.equal(missing.code, 0, missing.stderr);
	assert.equal(missing.stderr, '');
	assert.equal(missing.lastLine, `agent skill: not in ${folder} ('artdrop skill install' puts it there)`);

	const install = async () => assert.equal((await w.run(['skill', 'install'])).code, 0);
	await install();
	writeFileSync(join(folder, 'notes.md'), 'mine\n');
	const upToDate = async () => {
		const current = await w.run(['status']);
		assert.equal(current.code, 0);
		assert.equal(current.stderr, '');
		assert.equal(current.lastLine, `agent skill: up to date, in ${folder}`);
	};
	await upToDate();
	for (const spoil of [
		() => writeFileSync(join(folder, 'SKILL.md'), '---\nname: artdrop\n---\nolder\n'),
		() => writeFileSync(join(folder, 'authoring.md'), 'older\n'),
		() => rmSync(join(folder, 'media.md')),
	]) {
		spoil();
		const outdated = await w.run(['status']);
		assert.equal(outdated.code, 0);
		assert.equal(outdated.lastLine, `agent skill: out of date, in ${folder}`);
		assert.equal(outdated.stderr, `artdrop: the agent skill in ${folder} is not the one this artdrop comes with: 'artdrop skill install' replaces it\n`);
		await install();
	}
	await upToDate();
});

test('status: another skill in the folder is not artdrop\'s, and one that can\'t be read is said so; neither fails the Site', async (t) => {
	const w = await world(t);
	const folder = join(w.home, '.agents', 'skills', 'artdrop');
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, 'SKILL.md'), '---\nname: other\n---\n');
	const other = await w.run(['status']);
	assert.equal(other.code, 0);
	assert.match(other.lastLine, /^agent skill: not installed: .* holds something other than the artdrop skill: .*--force/);

	rmSync(join(folder, 'SKILL.md'));
	mkdirSync(join(folder, 'SKILL.md'));
	const unreadable = await w.run(['status']);
	assert.equal(unreadable.code, 0);
	assert.match(unreadable.lastLine, /^agent skill: can't be checked: /);
});

test('status: an outdated or dangling symlink says to remove it, since skill install refuses one', async (t) => {
	const w = await world(t);
	const skills = join(w.home, '.agents', 'skills');
	const link = join(skills, 'artdrop');
	const copy = join(w.dir, 'copy');
	mkdirSync(skills, { recursive: true });
	symlinkSync(copy, link);
	const dangling = await w.run(['status']);
	assert.equal(dangling.code, 0);
	assert.match(dangling.lastLine, /^agent skill: not installed: .* is a symlink: remove it first/);

	mkdirSync(copy);
	writeFileSync(join(copy, 'SKILL.md'), '---\nname: artdrop\n---\nolder\n');
	const outdated = await w.run(['status']);
	assert.equal(outdated.code, 0);
	assert.match(outdated.lastLine, /^agent skill: out of date/);
	assert.match(outdated.stderr, /is a symlink: remove it first/);
	assert.doesNotMatch(outdated.stderr, /replaces it/);
});

test('status: the path of the agent skill is absolute even when HOME is not', async (t) => {
	const w = await world(t);
	const r = await w.run(['status', '--json'], { env: { HOME: 'here', XDG_CONFIG_HOME: join(w.home, '.config') } });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(JSON.parse(r.stdout).skill.path, join(w.cwd, 'here', '.agents', 'skills', 'artdrop'));
});
