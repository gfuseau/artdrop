// `artdrop skill install`: copies the agent skill bundled with this Publisher
// into a folder agents read skills from. It needs no Site and no token.

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { Failure } from './core/failures.ts';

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

// installSkill: puts the skill's files in `target`, the skill's own folder
// (default: ~/.agents/skills/artdrop), and returns its absolute path. A folder
// that holds something else is refused unless `force`. Only the skill's files
// are ever written, and nothing else in the folder is removed.
export async function installSkill(target?: string, force = false): Promise<string> {
	const { folder, files } = await bundledSkill();
	const contents = await Promise.all(files.map(async (name) => ({ name, content: await readFile(join(folder, name)) })));
	const dir = resolve(target ?? join(homedir(), '.agents', 'skills', NAME));
	try {
		await checkTarget(dir, force);
		await mkdir(dir, { recursive: true });
		for (const { name, content } of contents) await replaceFile(join(dir, name), content);
	} catch (e) {
		if (e instanceof Failure) throw e;
		throw new Failure('filesystem', `can't install the skill in ${dir}: ${(e as Error).message}`);
	}
	return dir;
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

// replaceFile: writes a new file, then moves it into place, so the file is
// whole at any moment and a symlink there is replaced instead of followed.
async function replaceFile(path: string, content: Uint8Array): Promise<void> {
	const temp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
	try {
		await writeFile(temp, content, { flag: 'wx' });
		await rename(temp, path);
	} catch (e) {
		await rm(temp, { force: true });
		throw e;
	}
}
