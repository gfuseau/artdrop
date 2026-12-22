// Writing a file of this machine whole: the Publisher config, the stored tokens
// and the agent skill.

import { randomUUID } from 'node:crypto';
import { renameSync, rmSync, writeFileSync } from 'node:fs';

// replaceFile: writes the content beside the file, then renames it over the
// file: it is whole at any moment, a symlink there is replaced instead of
// followed, and the mode of the one before doesn't stay.
export function replaceFile(path: string, content: string | Uint8Array, mode = 0o666): void {
	const draft = `${path}.${randomUUID()}.tmp`;
	try {
		writeFileSync(draft, content, { mode, flag: 'wx' });
		renameSync(draft, path);
	} catch (e) {
		rmSync(draft, { force: true });
		throw e;
	}
}
