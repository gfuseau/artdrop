// Writing a file of this machine whole: the stored tokens and the agent skill.

import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';

// replaceFile: writes the content beside the file, then renames it over the
// file: it is whole at any moment, a symlink there is replaced instead of
// followed, and the mode of the one before doesn't stay.
export async function replaceFile(path: string, content: string | Uint8Array, mode = 0o666): Promise<void> {
	const draft = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(draft, content, { mode, flag: 'wx' });
		await rename(draft, path);
	} catch (e) {
		await rm(draft, { force: true });
		throw e;
	}
}
