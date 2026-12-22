// Where `get` puts an Artifact, and `new-site` a new Site: a folder that is new or empty. Checking the
// target (prepareTarget) creates nothing; placing the files (place) does, and
// undoes all of it if it fails or the process is interrupted (undoAll), so a
// failed get leaves neither a half-copied folder nor anything else behind.
// Nothing is staged elsewhere (TMPDIR included): the files are in memory.

import { mkdir, readdir, stat, lstat, writeFile } from 'node:fs/promises';
import { readdirSync, rmSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Failure } from './failures.ts';
import type { InputFile } from './repo.ts';

// Test hook (config.ts parses it): after `after` files are written, throw
// ('fail') or hang until killed ('hang').
export interface GetFault {
	mode: 'fail' | 'hang';
	after: number;
}

const errCode = (e: unknown) => (e as NodeJS.ErrnoException).code;

// prepareTarget: the absolute, normalised path for `dir` (relative paths
// resolve against the current directory), after checking it can take an
// Artifact: new (missing parents are fine) or an empty folder (a symlink to
// one counts). A file, a symlink to a file, a dangling symlink, a parent that
// is a file, an unreadable folder or a non-empty folder is refused untouched.
export async function prepareTarget(dir: string): Promise<string> {
	const target = resolve(dir);
	let p = target;
	for (;;) {
		try {
			const st = await stat(p);
			if (!st.isDirectory()) throw new Failure('refused', `${p} is a file: pick a new or empty folder`);
			break;
		} catch (e) {
			if (e instanceof Failure) throw e;
			if (errCode(e) === 'ENOENT') {
				if ((await lstat(p).catch(() => undefined))?.isSymbolicLink()) {
					throw new Failure('refused', `${p} is a symlink that leads nowhere: pick a new or empty folder`);
				}
			} else if (errCode(e) !== 'ENOTDIR') {
				throw new Failure('refused', `can't read ${p}: ${(e as Error).message}`);
			}
			const parent = dirname(p);
			if (parent === p) throw new Failure('refused', `can't resolve ${dir}`);
			p = parent;
		}
	}
	if (p === target) {
		let entries: string[];
		try {
			entries = await readdir(target);
		} catch (e) {
			throw new Failure('refused', `can't read ${target}: ${(e as Error).message}`);
		}
		if (entries.length) throw new Failure('refused', `${target} is not empty: pick a new or empty folder`);
	}
	return target;
}

// What each unfinished place() would remove again.
const undos = new Set<() => void>();
export function undoAll(): void {
	for (const undo of [...undos]) undo();
}

// pathInside: where a file goes under `target`, refused if its path leads out of
// it. Git allows a name such as `..\x`, which on Windows is a path.
function pathInside(target: string, path: string): string {
	const full = resolve(target, path);
	const rest = relative(target, full);
	if (rest === '' || rest === '..' || rest.startsWith(`..${sep}`) || isAbsolute(rest)) {
		throw new Failure('refused', `${path} leads out of ${target}: nothing was written`);
	}
	return full;
}

// place: writes the files under `target` (checked by prepareTarget), or none if
// a path leads out of it. Any failure removes what it made and rethrows as a Failure.
export async function place(target: string, files: readonly InputFile[], fault?: GetFault): Promise<void> {
	const placed = files.map((f) => ({ path: pathInside(target, f.path), content: f.content }));
	let created: string | undefined; // the first folder this call made
	let wasEmptyExisting = false;
	const undo = () => {
		undos.delete(undo);
		try {
			if (created) rmSync(created, { recursive: true, force: true });
			else if (wasEmptyExisting) for (const name of readdirSync(target)) rmSync(join(target, name), { recursive: true, force: true });
		} catch {}
	};
	undos.add(undo);
	try {
		created = await mkdir(target, { recursive: true });
		wasEmptyExisting = created === undefined;
		let written = 0;
		for (const { path, content } of placed) {
			if (fault && written === fault.after) {
				if (fault.mode === 'fail') throw new Error('forced filesystem failure');
				await new Promise((r) => setTimeout(r, 60_000));
			}
			await mkdir(dirname(path), { recursive: true });
			await writeFile(path, content);
			written++;
		}
	} catch (e) {
		undo();
		throw new Failure('filesystem', `could not write ${target}: ${(e as Error).message}`);
	}
	undos.delete(undo);
}
