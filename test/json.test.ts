// `--json`: a command that ran prints one JSON object on stdout and nothing on
// stderr. One that failed prints nothing on stdout and the same text on stderr
// as without --json; only a status whose checks failed still prints its object.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ENV, saveSites } from '../src/config.ts';
import { CLI, type CliResult, goodPage, linkFor, siteOf, withKeyring, type World, world } from './helpers.ts';

// parsed: the object on stdout, which must be all there is on it.
function parsed(r: CliResult): unknown {
	assert.match(r.stdout, /^\{.*\}\n$/, 'one object, on one line');
	return JSON.parse(r.stdout);
}

function page(w: World, html: string): string {
	const path = join(w.dir, 'page.html');
	writeFileSync(path, html);
	return path;
}

test('publish --json: the Site, slug and Link, with an empty list of warnings for a good page', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', page(w, goodPage(linkFor('poster'))), 'poster', '--json']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	assert.deepEqual(parsed(r), { site: 'main', slug: 'poster', link: 'https://a.example/poster/', warnings: [] });
});

test('publish --json: warnings are in the object, without their stderr prefix, and nothing is on stderr', async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', page(w, '<!doctype html><p>hello</p>'), 'poster', '--json']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	const { warnings, ...rest } = parsed(r) as { warnings: string[] };
	assert.deepEqual(rest, { site: 'main', slug: 'poster', link: linkFor('poster') });
	assert.equal(warnings.length, 3, warnings.join('\n'));
	assert.doesNotMatch(warnings.join('\n'), /warning:|artdrop:/);
	assert.match(warnings[0]!, /page\.html has no <title>/);
	assert.match(warnings[1]!, /page\.html has no viewport/);
	assert.match(warnings[2]!, /page\.html is missing link-preview tags/);
});

test('publish --json: a deploy that fails leaves stdout empty, and stderr says all it says without --json, warnings included', async (t) => {
	const inText = await world(t);
	const inJson = await world(t);
	for (const w of [inText, inJson]) w.fake.deployMode = 'failure';
	const text = await inText.run(['publish', inText.makeHtml(), 'poster']);
	const json = await inJson.run(['publish', inJson.makeHtml(), 'poster', '--json']);
	assert.equal(json.code, 1);
	assert.equal(json.stdout, '');
	assert.match(json.stderr, /^artdrop: warning: .*page\.html has no viewport/m);
	assert.match(json.stderr, /not confirmed live/);
	assert.equal(json.code, text.code);
	assert.equal(json.stderr.replaceAll(inJson.dir, ''), text.stderr.replaceAll(inText.dir, ''));
});

test('publish --json: interrupted while waiting for the deploy, the warnings are still given, on stderr', { skip: process.platform === 'win32' }, async (t) => {
	const w = await world(t);
	w.fake.deployMode = 'stuck';
	const child = spawn(process.execPath, [CLI, 'publish', w.makeHtml(), 'poster', '--json'], { cwd: w.cwd, env: { ...w.env, [ENV.pollSecs]: '60' } });
	let stdout = '';
	let stderr = '';
	child.stdout.on('data', (d) => (stdout += d));
	child.stderr.on('data', (d) => (stderr += d));
	const closed = new Promise<number | null>((resolve) => child.on('close', resolve));
	for (let i = 0; i < 200 && !w.fake.requests.some((q) => q.path.includes('/actions/')); i++) await new Promise((r) => setTimeout(r, 50));
	child.kill('SIGTERM');
	assert.equal(await closed, 143);
	assert.equal(stdout, '');
	assert.match(stderr, /^artdrop: warning: .*no viewport/m);
});

test('update --json: changed says whether the Artifact changed, and an unchanged update is no warning', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('poster');
	const good = page(w, goodPage(linkFor('poster')));
	const expected = { site: 'main', slug: 'poster', link: 'https://a.example/poster/', warnings: [] };
	for (const changed of [true, false]) {
		const r = await w.run(['update', 'poster', good, '--json']);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.stderr, '');
		assert.deepEqual(parsed(r), { ...expected, changed });
	}
});

test('update --json: warnings are in the object, unchanged or not', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('poster');
	const html = page(w, goodPage(linkFor('poster')).replace(/<title>.*<\/title>/, ''));
	for (const changed of [true, false]) {
		const r = await w.run(['update', 'poster', html, '--json']);
		assert.equal(r.stderr, '');
		const o = parsed(r) as { changed: boolean; warnings: string[] };
		assert.equal(o.changed, changed);
		assert.equal(o.warnings.length, 1, o.warnings.join('\n'));
		assert.match(o.warnings[0]!, /has no <title>/);
	}
});

test('get --json: the Site, slug and absolute folder', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('poster');
	const r = await w.run(['get', 'poster', 'out', '--json']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	assert.deepEqual(parsed(r), { site: 'main', slug: 'poster', dir: join(w.cwd, 'out') });
	assert.deepEqual(readdirSync(join(w.cwd, 'out')), ['index.html']);
});

test('delete --json: the Site, slug and the Link that no longer works', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('poster');
	const r = await w.run(['delete', 'poster', '--json']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	assert.deepEqual(parsed(r), { site: 'main', slug: 'poster', link: 'https://a.example/poster/' });
});

test('list --json: a row per Artifact, newest first, with its full date', async (t) => {
	const w = await world(t);
	w.fake.seedArtifact('abc23456', '<title>Quarterly "report" · café</title>', { date: '2026-03-04T10:00:00Z' });
	w.fake.seedArtifact('poster', '<p>no title</p>', { date: '2026-03-04T11:30:00Z' });
	const r = await w.run(['list', '--json']);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	assert.deepEqual(parsed(r), {
		site: 'main',
		total: 2,
		rows: [
			{ slug: 'poster', title: '(untitled)', updated: '2026-03-04T11:30:00Z', link: 'https://a.example/poster/' },
			{ slug: 'abc23456', title: 'Quarterly "report" · café', updated: '2026-03-04T10:00:00Z', link: 'https://a.example/abc23456/' },
		],
	});
});

test('list --json: total counts every match, though without --all at most 20 rows are given', async (t) => {
	const w = await world(t);
	for (let i = 10; i < 32; i++) w.fake.seedArtifact(`page-${i}`, `<title>Page ${i}</title>`);
	w.fake.seedArtifact('poster');
	const counts = async (...args: string[]) => {
		const { total, rows } = parsed(await w.run(['list', ...args, '--json'])) as { total: number; rows: unknown[] };
		return [total, rows.length];
	};
	assert.deepEqual(await counts('page'), [22, 20]);
	assert.deepEqual(await counts('page', '--all'), [22, 22]);
});

test('list --json: with nothing to show it is still one object, with no rows', async (t) => {
	const w = await world(t);
	for (const words of [[], ['nothing']]) {
		const r = await w.run(['list', ...words, '--json']);
		assert.equal(r.code, 0, r.stderr);
		assert.deepEqual(parsed(r), { site: 'main', total: 0, rows: [] });
	}
});

const CHECKS = ['repository', 'branch', 'site-config', 'deploy-runs', 'write'];

test('status --json: each Site with its target, visibility, linkBase, token source and checks; a public one is a warning', async (t) => {
	const w = await world(t);
	const repo = w.fake.addRepo({ owner: 'your-org', repo: 'public-site', private: false, token: 'public-token-for-tests', branch: 'live', site: { linkBase: 'https://public.example' } });
	saveSites({ default: 'main', sites: { main: siteOf(w.fake), public: siteOf(repo) } }, w.env);
	const env = { [ENV.token]: '', ...withKeyring(w, { 'site:main': w.fake.token, 'site:public': repo.token }) };
	const r = await w.run(['status', '--json'], { env });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	const { warnings, ...rest } = parsed(r) as { warnings: string[] };
	const checks = CHECKS.map((name) => ({ name, outcome: 'ok' }));
	assert.deepEqual(rest, {
		ok: true,
		sites: [
			{
				site: 'main',
				default: true,
				target: { owner: 'your-name', repo: 'your-site', branch: 'main' },
				visibility: 'private',
				linkBase: 'https://a.example',
				token: { source: 'the OS keyring (artdrop, site:main)' },
				checks,
				ok: true,
			},
			{
				site: 'public',
				default: false,
				target: { owner: 'your-org', repo: 'public-site', branch: 'live' },
				visibility: 'public',
				linkBase: 'https://public.example',
				token: { source: 'the OS keyring (artdrop, site:public)' },
				checks,
				ok: true,
			},
		],
		skill: { path: join(w.home, '.agents', 'skills', 'artdrop'), state: 'missing' },
	});
	assert.equal(warnings.length, 1);
	assert.match(warnings[0]!, /^the Site 'public' is in a public repository/);
	assert.ok(!r.stdout.includes(w.fake.token) && !r.stdout.includes(repo.token));
});

test('status --json: an outdated agent skill is a warning, and the object stays ok', async (t) => {
	const w = await world(t);
	const path = join(w.home, '.agents', 'skills', 'artdrop');
	mkdirSync(path, { recursive: true });
	writeFileSync(join(path, 'SKILL.md'), '---\nname: artdrop\n---\nolder\n');
	const r = await w.run(['status', '--json']);
	assert.equal(r.code, 0);
	assert.equal(r.stderr, '');
	const { ok, skill, warnings } = parsed(r) as { ok: boolean; skill: object; warnings: string[] };
	assert.equal(ok, true);
	assert.deepEqual(skill, { path, state: 'outdated' });
	assert.equal(warnings.length, 1);
	assert.match(warnings[0]!, /artdrop skill install/);
});

test('status --json: an agent skill that can\'t be read gives its error, no warning, and the object stays ok', async (t) => {
	const w = await world(t);
	const path = join(w.home, '.agents', 'skills', 'artdrop');
	mkdirSync(join(path, 'SKILL.md'), { recursive: true });
	const r = await w.run(['status', '--json']);
	assert.equal(r.code, 0);
	assert.equal(r.stderr, '');
	const { ok, skill, warnings } = parsed(r) as { ok: boolean; skill: { path: string; state: string; error: string }; warnings: string[] };
	assert.equal(ok, true);
	assert.equal(skill.path, path);
	assert.equal(skill.state, 'unreadable');
	assert.match(skill.error, /EISDIR/);
	assert.deepEqual(warnings, []);
});

test('status --json: a failed check still prints the object, not ok, with why and what to fix, and exits 1', async (t) => {
	const w = await world(t);
	w.fake.changeMode = { kind: 'noContents' };
	const r = await w.run(['status', '--json']);
	assert.equal(r.code, 1);
	assert.equal(r.stderr, "artdrop: a check failed for the Site 'main'\n");
	const { ok, sites } = parsed(r) as { ok: boolean; sites: { ok: boolean; visibility: string; linkBase: string | null; checks: { name: string; outcome: string; error?: string }[] }[] };
	assert.equal(ok, false);
	assert.equal(sites[0]!.ok, false);
	assert.equal(sites[0]!.visibility, 'private');
	assert.equal(sites[0]!.linkBase, null);
	assert.deepEqual(sites[0]!.checks.map((c) => [c.name, c.outcome]), [['repository', 'ok'], ['branch', 'failed'], ['site-config', 'skipped'], ['deploy-runs', 'skipped'], ['write', 'failed']]);
	assert.match(sites[0]!.checks[1]!.error!, /missing permission: Contents: Read on your-name\/your-site$/);
	assert.deepEqual(sites[0]!.checks.map((c) => 'error' in c), [false, true, false, false, true]);
});

test('status --json: when site.config.json cannot be read, linkBase is null and the other checks still report', async (t) => {
	const w = await world(t);
	w.fake.commitFiles('drop the Site config', { 'site.config.json': null });
	const r = await w.run(['status', '--json']);
	assert.equal(r.code, 1);
	const { ok, sites } = parsed(r) as { ok: boolean; sites: { ok: boolean; visibility: string; linkBase: string | null; checks: { name: string; outcome: string; error?: string }[] }[] };
	assert.equal(ok, false);
	assert.equal(sites[0]!.ok, false);
	assert.equal(sites[0]!.visibility, 'private');
	assert.equal(sites[0]!.linkBase, null);
	assert.deepEqual(sites[0]!.checks.map((c) => [c.name, c.outcome]), [['repository', 'ok'], ['branch', 'ok'], ['site-config', 'failed'], ['deploy-runs', 'skipped'], ['write', 'ok']]);
});

test('status --json: with no token, the token says why, nothing is checked and visibility and linkBase are unknown', async (t) => {
	const w = await world(t);
	const r = await w.run(['status', '--json'], { env: { [ENV.token]: '' } });
	assert.equal(r.code, 1);
	const { sites } = parsed(r) as { sites: { token: { source: null; error: string }; visibility: null; linkBase: null; checks: unknown[]; ok: boolean }[] };
	const { token, visibility, linkBase, checks, ok } = sites[0]!;
	assert.equal(token.source, null);
	assert.match(token.error, /no GitHub token for the Site 'main'/);
	assert.equal(visibility, null);
	assert.equal(linkBase, null);
	assert.deepEqual(checks, CHECKS.map((name) => ({ name, outcome: 'skipped' })));
	assert.equal(ok, false);
	assert.deepEqual(w.fake.requests, []);
});

test('--json: site is the name of the Site targeted, --site or ARTDROP_SITE', async (t) => {
	const w = await world(t);
	saveSites({ default: 'other', sites: { other: { owner: 'x', repo: 'y', branch: 'main' }, 'my-site': siteOf(w.fake) } }, w.env);
	for (const [args, env] of [[['--site', 'my-site'], {}], [[], { ARTDROP_SITE: 'my-site' }]] as [string[], Record<string, string>][]) {
		const r = await w.run(['list', '--json', ...args], { env });
		assert.equal(r.code, 0, r.stderr);
		assert.equal((parsed(r) as { site: string }).site, 'my-site');
	}
});

// Every command with --json: the arguments that make it run.
const COMMANDS: Record<string, string[]> = {
	publish: ['page.html', 'poster'],
	update: ['poster', 'page.html'],
	get: ['poster', 'out'],
	delete: ['poster'],
	list: [],
	status: [],
};
for (const [command, args] of Object.entries(COMMANDS)) {
	test(`${command} --json: wrong arguments or an unknown Site exit 2, with the reason on stderr and nothing on stdout`, async (t) => {
		const w = await world(t);
		w.makeHtml();
		for (const [wrong, says] of [[['--bogus'], /usage: artdrop .*\[--json\]/], [['--site', 'nope'], /unknown Site 'nope'/]] as [string[], RegExp][]) {
			const r = await w.run([command, ...args, '--json', ...wrong], { cwd: w.dir });
			assert.equal(r.code, 2);
			assert.equal(r.stdout, '');
			assert.match(r.stderr, says);
		}
		assert.deepEqual(w.fake.requests, []);
	});

	// status is the exception, tested above.
	if (command === 'status') continue;
	test(`${command} --json: a token GitHub refuses exits 1, with the reason on stderr and nothing on stdout`, async (t) => {
		const w = await world(t);
		w.makeHtml();
		w.fake.changeMode = { kind: 'authFailure', as: 'bad-credentials' };
		const r = await w.run([command, ...args, '--json'], { cwd: w.dir });
		assert.equal(r.code, 1);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /^artdrop: .*Bad credentials/);
	});
}
