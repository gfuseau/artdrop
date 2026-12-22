// `artdrop skill install`: copies the agent skill bundled with this Publisher
// into a folder agents read skills from. It needs no Site and no token. The copy
// doesn't follow the Publisher's updates, so `artdrop status` checks it (checkSkill).

import { lstat, mkdir, readdir, readFile, realpath, stat, symlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { Failure } from './core/failures.ts';
import { replaceFile } from './replace-file.ts';

// The skill's name, as its SKILL.md declares it.
const NAME = 'artdrop';
const MAIN = 'SKILL.md';

// bundledSkill: where the skill's files are, and their names. The folder is
// beside this file's own at the root of the package, both in a checkout (src/)
// and once compiled (dist/). SKILL.md comes first: an install that stops
// halfway is then recognised as this skill's, and the next one completes it.
export async function bundledSkill(): Promise<{ folder: string; files: string[] }> {
	const folder = join(import.meta.dirname, '..', 'skill');
	const others = (await readdir(folder)).filter((f) => f !== MAIN).sort();
	return { folder, files: [MAIN, ...others] };
}

// defaultFolder: where the skill goes without --target.
const defaultFolder = (): string => resolve(homedir(), '.agents', 'skills', NAME);

// installSkill: puts the skill's files in `target`, the skill's own folder
// (default: ~/.agents/skills/artdrop), and returns its absolute path. A folder
// that holds something else is refused unless `force`. Only the skill's files
// are ever written, and nothing else in the folder is removed.
export async function installSkill(target?: string, force = false): Promise<string> {
	const { folder, files } = await bundledSkill();
	const contents = await Promise.all(files.map(async (name) => ({ name, content: await readFile(join(folder, name)) })));
	const dir = target === undefined ? defaultFolder() : resolve(target);
	try {
		await checkTarget(dir, force);
		await mkdir(dir, { recursive: true });
		for (const { name, content } of contents) replaceFile(join(dir, name), content);
	} catch (e) {
		if (e instanceof Failure) throw e;
		throw new Failure('filesystem', `can't install the skill in ${dir}: ${(e as Error).message}`);
	}
	return dir;
}

// linkForClaudeCode: Claude Code reads skills from ~/.claude/skills only, so the
// skill in the default folder is linked there: one copy, updated once. Nothing
// happens on a machine without ~/.claude. What is already there is never
// replaced: `problem` says so, and the install stands.
export async function linkForClaudeCode(dir: string): Promise<{ link?: string; problem?: string }> {
	const home = resolve(homedir(), '.claude');
	const link = join(home, 'skills', NAME);
	try {
		if (!(await stat(home).catch(ifMissing))?.isDirectory()) return {};
		if (await lstat(link).catch(ifMissing)) {
			if ((await realpath(link).catch(ifMissing)) === (await realpath(dir))) return { link };
			return { problem: `Claude Code reads ${link}, which is not this copy: remove it and run 'artdrop skill install' again` };
		}
		await mkdir(join(home, 'skills'), { recursive: true });
		await symlink(dir, link, 'junction'); // the type matters on Windows only
		return { link };
	} catch (e) {
		return { problem: `can't link the skill in ${link}, where Claude Code reads it: ${(e as Error).message}` };
	}
}

// checkTarget: refuses a target the skill can't go to. A symlink is refused
// even with `force`: the files would land in the folder it leads to, such as a
// checkout's.
async function checkTarget(dir: string, force: boolean): Promise<void> {
	const st = await lstat(dir).catch(ifMissing);
	if (!st) return;
	if (st.isSymbolicLink()) throw new Failure('refused', `${dir} is a symlink: remove it first, or pick another folder`);
	if (!st.isDirectory()) throw new Failure('refused', `${dir} is a file: pick another folder`);
	if (force || (await readdir(dir)).length === 0) return;
	const main = await readFile(join(dir, MAIN), 'utf8').catch(ifMissing);
	if (main === undefined || !isThisSkill(main)) {
		throw new Failure('refused', `${dir} holds something other than the ${NAME} skill: pick another folder, or overwrite the files of the same name with --force`);
	}
}

function ifMissing(e: NodeJS.ErrnoException): undefined {
	if (e.code !== 'ENOENT') throw e;
}

// isThisSkill: whether a SKILL.md names this skill in its frontmatter.
function isThisSkill(text: string): boolean {
	const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---\s*?(?:\n|$)/)?.[1] ?? '';
	return frontmatter.split(/\r?\n/).some((line) => line.match(/^name:\s*(["']?)(.*?)\1\s*$/)?.[2] === NAME);
}

// The skill in the default folder, against the bundled one. An install made
// elsewhere, with --target, is not known here. `missing` covers a folder that
// holds something else.
export interface SkillReport {
	path: string;
	state: 'current' | 'outdated' | 'missing' | 'unreadable';
	// Why it can't be read or, when outdated or missing, why an install would be
	// refused there.
	error?: string;
}

// checkSkill: compares the skill's own files only, the ones an install writes.
export async function checkSkill(): Promise<SkillReport> {
	const { folder, files } = await bundledSkill();
	let path = `~/.agents/skills/${NAME}`;
	try {
		// Throws for a user with no home folder.
		path = defaultFolder();
		const state = await compare(path, folder, files);
		return { path, state, ...(state !== 'current' && { error: await refusal(path) }) };
	} catch (e) {
		return { path, state: 'unreadable', error: (e as Error).message };
	}
}

async function compare(path: string, folder: string, files: string[]): Promise<'current' | 'outdated' | 'missing'> {
	const main = await readFile(join(path, MAIN), 'utf8').catch(ifMissing);
	if (main === undefined || !isThisSkill(main)) return 'missing';
	for (const name of files) {
		const [bundled, installed] = await Promise.all([readFile(join(folder, name)), readFile(join(path, name)).catch(ifMissing)]);
		if (!installed?.equals(bundled)) return 'outdated';
	}
	return 'current';
}

// refusal: why `artdrop skill install` would refuse this folder; undefined if it wouldn't.
async function refusal(path: string): Promise<string | undefined> {
	try {
		await checkTarget(path, false);
	} catch (e) {
		if (e instanceof Failure) return e.message;
		throw e;
	}
}

// skillLine: the check as a person reads it.
export function skillLine({ path, state, error }: SkillReport): string {
	const says = {
		current: `up to date, in ${path}`,
		outdated: `out of date, in ${path}`,
		missing: error ? `not installed: ${error}` : `not in ${path} ('artdrop skill install' puts it there)`,
		unreadable: `can't be checked: ${error}`,
	};
	return `agent skill: ${says[state]}`;
}

// skillJson: the check as a program reads it (README.md lists the fields).
export function skillJson({ path, state, error }: SkillReport): object {
	return { path, state, ...(error !== undefined && { error }) };
}

// skillNotice: what to do about an outdated skill; none for any other. The
// installed one may also be newer than this Publisher, or edited by hand.
export function skillNotice({ path, state, error }: SkillReport): string | undefined {
	if (state !== 'outdated') return undefined;
	return `the agent skill in ${path} is not the one this artdrop comes with: ${error ?? "'artdrop skill install' replaces it"}`;
}
