// `artdrop skill install`: copying the bundled agent skill, driven as a black
// box. HOME is always a temporary folder.

import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runCli, world } from './helpers.ts';

const BUNDLED = join(import.meta.dirname, '..', 'skill');
const FILES = ['SKILL.md', 'authoring.md', 'media.md'];

// filesOf: every file of a folder, with its text.
function filesOf(folder: string): Record<string, string> {
	return Object.fromEntries(readdirSync(folder).sort().map((f) => [f, readFileSync(join(folder, f), 'utf8')]));
}

const bundled = (): Record<string, string> => Object.fromEntries(FILES.map((f) => [f, readFileSync(join(BUNDLED, f), 'utf8')]));

// Another skill that only mentions this one, outside its own name.
const OTHER_SKILL = '---\nname: other\ndescription: Not artdrop.\nmetadata:\n  name: artdrop\n---\n\nname: artdrop\n';

test('skill install: with no Site and no token, the skill lands in ~/.agents/skills/artdrop, whose path is the last line', async (t) => {
	const w = await world(t);
	const home = join(w.dir, 'fresh-home');
	mkdirSync(home);
	const r = await runCli(['skill', 'install'], w.cwd, { PATH: w.env.PATH!, HOME: home });
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.stderr, '');
	const folder = join(home, '.agents', 'skills', 'artdrop');
	assert.equal(r.lastLine, folder);
	assert.deepEqual(filesOf(folder), bundled());
	assert.deepEqual(readdirSync(home), ['.agents']);
});

test('skill install: with a ~/.claude, Claude Code gets a link to the same copy, and running it again keeps it', async (t) => {
	const w = await world(t);
	mkdirSync(join(w.home, '.claude'));
	const folder = join(w.home, '.agents', 'skills', 'artdrop');
	const link = join(w.home, '.claude', 'skills', 'artdrop');
	for (let i = 0; i < 2; i++) {
		const r = await w.run(['skill', 'install']);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.stderr, '');
		assert.equal(r.stdout, `linked for Claude Code: ${link}\n${folder}\n`);
		assert.equal(realpathSync(link), realpathSync(folder));
		assert.deepEqual(filesOf(link), bundled());
	}
});

for (const [what, make] of [
	['another skill', (link: string) => (mkdirSync(link), writeFileSync(join(link, 'SKILL.md'), OTHER_SKILL))],
	['a dangling symlink', (link: string) => symlinkSync('nowhere', link)],
] as const) {
	test(`skill install: ${what} in ~/.claude/skills/artdrop is left alone, with a warning, and the skill is installed`, async (t) => {
		const w = await world(t);
		const link = join(w.home, '.claude', 'skills', 'artdrop');
		mkdirSync(join(link, '..'), { recursive: true });
		make(link);
		const before = lstatSync(link).ino;
		const r = await w.run(['skill', 'install']);
		assert.equal(r.code, 0, r.stderr);
		const folder = join(w.home, '.agents', 'skills', 'artdrop');
		assert.equal(r.stdout, `${folder}\n`);
		assert.deepEqual(filesOf(folder), bundled());
		assert.ok(r.stderr.startsWith(`artdrop: warning: Claude Code reads ${link}, `), r.stderr);
		assert.equal(lstatSync(link).ino, before);
	});
}

test('skill install: a ~/.claude/skills that is a file is left alone, with a warning, and the skill is installed', async (t) => {
	const w = await world(t);
	const file = join(w.home, '.claude', 'skills');
	mkdirSync(join(w.home, '.claude'));
	writeFileSync(file, 'mine\n');
	const r = await w.run(['skill', 'install']);
	assert.equal(r.code, 0, r.stderr);
	const folder = join(w.home, '.agents', 'skills', 'artdrop');
	assert.equal(r.stdout, `${folder}\n`);
	assert.deepEqual(filesOf(folder), bundled());
	assert.match(r.stderr, /^artdrop: warning: can't link the skill in /);
	assert.equal(readFileSync(file, 'utf8'), 'mine\n');
});

test('skill install: a ~/.claude that leads to a folder gets the link there, and one that is a file is ignored', async (t) => {
	const w = await world(t);
	const folder = join(w.home, '.agents', 'skills', 'artdrop');
	const claude = join(w.home, '.claude');
	writeFileSync(claude, 'mine\n');
	const ignored = await w.run(['skill', 'install']);
	assert.deepEqual([ignored.code, ignored.stdout, ignored.stderr], [0, `${folder}\n`, '']);
	assert.equal(readFileSync(claude, 'utf8'), 'mine\n');

	const elsewhere = join(w.dir, 'dotfiles');
	mkdirSync(elsewhere);
	rmSync(claude);
	symlinkSync(elsewhere, claude);
	const linked = await w.run(['skill', 'install']);
	assert.equal(linked.code, 0, linked.stderr);
	assert.equal(realpathSync(join(elsewhere, 'skills', 'artdrop')), realpathSync(folder));
});

test("skill install: --target is the skill's own folder, made with its missing parents, and HOME is left alone", async (t) => {
	const w = await world(t);
	mkdirSync(join(w.home, '.claude'));
	const before = readdirSync(w.home);
	const r = await w.run(['skill', 'install', '--target', 'deep/er/my-skill']);
	assert.equal(r.code, 0, r.stderr);
	const folder = join(w.cwd, 'deep', 'er', 'my-skill');
	assert.equal(r.lastLine, folder);
	assert.deepEqual(filesOf(folder), bundled());
	assert.deepEqual(readdirSync(w.home), before);
	assert.deepEqual(readdirSync(join(w.home, '.claude')), []);
	assert.deepEqual(w.fake.requests, []);
});

test('skill install: an empty folder is installed into', async (t) => {
	const w = await world(t);
	const folder = join(w.dir, 'empty');
	mkdirSync(folder);
	const r = await w.run(['skill', 'install', '--target', folder]);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(filesOf(folder), bundled());
});

test('skill install: running it again changes nothing, and brings an older install up to date, keeping files that are not its own', async (t) => {
	const w = await world(t);
	const folder = join(w.home, '.agents', 'skills', 'artdrop');
	for (let i = 0; i < 2; i++) {
		const r = await w.run(['skill', 'install']);
		assert.equal(r.code, 0, r.stderr);
		assert.equal(r.lastLine, folder);
		assert.deepEqual(filesOf(folder), bundled());
	}
	const older = join(w.dir, 'older');
	mkdirSync(older);
	writeFileSync(join(older, 'SKILL.md'), '---\r\ndescription: Older.\r\nname: "artdrop"\r\n---\r\nold\r\n');
	writeFileSync(join(older, 'media.md'), 'old\n');
	writeFileSync(join(older, 'notes.md'), 'mine\n');
	const r = await w.run(['skill', 'install', '--target', older]);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(filesOf(older), { ...bundled(), 'notes.md': 'mine\n' });
});

for (const [what, files] of [
	['another skill', { 'SKILL.md': OTHER_SKILL, 'media.md': 'theirs\n' }],
	['a folder that is no skill', { 'media.md': 'theirs\n', 'todo.txt': 'theirs\n' }],
] as const) {
	test(`skill install: ${what} is refused untouched, naming --force, which overwrites only the skill's own files`, async (t) => {
		const w = await world(t);
		const folder = join(w.dir, 'taken');
		mkdirSync(folder);
		for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
		const refused = await w.run(['skill', 'install', '--target', folder]);
		assert.equal(refused.code, 1);
		assert.equal(refused.stdout, '');
		assert.ok(refused.stderr.startsWith(`artdrop: ${folder} `), refused.stderr);
		assert.match(refused.stderr, /--force/);
		assert.deepEqual(filesOf(folder), files);

		const forced = await w.run(['skill', 'install', '--target', folder, '--force']);
		assert.equal(forced.code, 0, forced.stderr);
		assert.equal(forced.lastLine, folder);
		assert.deepEqual(filesOf(folder), { ...files, ...bundled() });
	});
}

test('skill install: a symlinked folder is refused, even with --force, and what it leads to is untouched', async (t) => {
	const w = await world(t);
	const checkout = join(w.dir, 'checkout');
	mkdirSync(checkout);
	const files = { 'SKILL.md': '---\nname: artdrop\n---\nmine\n' };
	writeFileSync(join(checkout, 'SKILL.md'), files['SKILL.md']);
	const link = join(w.dir, 'link');
	symlinkSync(checkout, link);
	const dangling = join(w.dir, 'dangling');
	symlinkSync(join(w.dir, 'nowhere'), dangling);
	for (const args of [[link], [link, '--force'], [`${link}/`, '--force'], [dangling, '--force']]) {
		const r = await w.run(['skill', 'install', '--target', ...args]);
		assert.equal(r.code, 1);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /^artdrop: .* is a symlink/);
	}
	assert.deepEqual(filesOf(checkout), files);
});

test('skill install: a symlinked file in the folder is replaced, and what it leads to is untouched', async (t) => {
	const w = await world(t);
	const mine = join(w.dir, 'mine.md');
	writeFileSync(mine, '---\nname: artdrop\n---\nmine\n');
	const folder = join(w.dir, 'installed');
	mkdirSync(folder);
	symlinkSync(mine, join(folder, 'SKILL.md'));
	const r = await w.run(['skill', 'install', '--target', folder]);
	assert.equal(r.code, 0, r.stderr);
	assert.deepEqual(filesOf(folder), bundled());
	assert.ok(lstatSync(join(folder, 'SKILL.md')).isFile());
	assert.equal(readFileSync(mine, 'utf8'), '---\nname: artdrop\n---\nmine\n');
});

test('skill install: a file at the target, or above it, is refused untouched, even with --force', async (t) => {
	const w = await world(t);
	const file = join(w.dir, 'file');
	writeFileSync(file, 'mine\n');
	for (const target of [file, join(file, 'artdrop')]) {
		const r = await w.run(['skill', 'install', '--target', target, '--force']);
		assert.equal(r.code, 1);
		assert.equal(r.stdout, '');
		assert.ok(r.stderr.startsWith('artdrop: ') && r.stderr.includes(target), r.stderr);
		assert.doesNotMatch(r.stderr, /unexpected/);
	}
	assert.equal(readFileSync(file, 'utf8'), 'mine\n');
});

for (const args of [['skill'], ['skill', 'remove'], ['skill', 'install', 'here'], ['skill', 'install', '--target', '']]) {
	test(`usage: '${['artdrop', ...args].map((a) => a || "''").join(' ')}' exits 2 and installs nothing`, async (t) => {
		const w = await world(t);
		const before = readdirSync(w.home);
		const r = await w.run(args);
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /skill install \[--target <dir>\] \[--force\]|--target/);
		assert.deepEqual(readdirSync(w.home), before);
		assert.deepEqual(readdirSync(w.cwd), []);
	});
}
