// Reading the input of publish and update: from disk, a file (published as the
// Artifact's index.html) or a folder, walked here; or a single page from stdin.
// The rules over the files read (index.html present, sensitive names, size
// limit) are the core's (core/input.ts); the ones only the disk can tell (what
// is a file, a folder, a symlink) are here. The input is never changed.

import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { Failure } from './core/failures.ts';
import { INDEX, refuseSensitiveName, requireIndex } from './core/input.ts';
import type { InputFile } from './core/repo.ts';

// readInput: the files of `path` (relative to the current directory), each with
// its `origin` (the path as given, joined with the file's path in a folder) for
// messages. Refuses a path that is neither a file nor a folder, a folder
// without a top-level index.html, and any symlink inside a folder (it would be
// published as its target, past the size check). A symlink given as the input
// itself is followed, unless the file it leads to is named like a secret.
export async function readInput(path: string): Promise<InputFile[]> {
	const abs = resolve(path);
	const st = await stat(abs).catch(() => undefined);
	if (st?.isFile()) {
		const real = await realpath(abs);
		if (basename(real) !== basename(abs)) refuseSensitiveName(real, `${path}, a symlink to ${real}`);
		return [{ path: INDEX, content: await readFile(real), origin: path }];
	}
	if (!st?.isDirectory()) throw new Failure('refused', `not a file or folder: ${path}`);
	const files: InputFile[] = [];
	const walk = async (rel: string): Promise<void> => {
		const entries = await readdir(join(abs, rel), { withFileTypes: true });
		entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		for (const e of entries) {
			const relPath = rel ? `${rel}/${e.name}` : e.name;
			const origin = join(path, relPath);
			if (e.isSymbolicLink()) throw new Failure('refused', `refusing symlink ${origin}: put the real file in the folder`);
			if (e.isDirectory()) await walk(relPath);
			else if (e.isFile()) files.push({ path: relPath, content: await readFile(join(abs, relPath)), origin });
			else throw new Failure('refused', `refusing ${origin}: not a regular file`);
		}
	};
	await walk('');
	requireIndex(files, path);
	return files;
}

// readStdin: the page on stdin, read to its end, as the Artifact's index.html.
// Refuses an empty one: what was to write the page most likely failed.
export async function readStdin(): Promise<InputFile[]> {
	const content = await buffer(process.stdin);
	if (content.byteLength === 0) throw new Failure('refused', 'stdin is empty: expected an HTML page');
	return [{ path: INDEX, content, origin: 'stdin' }];
}
