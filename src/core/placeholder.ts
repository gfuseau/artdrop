// The Link placeholder: an author who can't know the Link yet (a random one
// exists only once published) writes PLACEHOLDER in index.html, and the page
// lands with the Artifact's Link there. Nothing else is ever rewritten.

import { INDEX } from './input.ts';
import type { InputFile } from './repo.ts';

const PLACEHOLDER = '{{ARTIFACT_LINK}}';

// withLink: the files, with every PLACEHOLDER in the top-level index.html
// replaced by `link`. A page without one, and every other file, is returned as
// it is. Works on bytes (latin1 maps each byte to one character and back), so
// a page that is not UTF-8 keeps the rest of its bytes.
export function withLink(files: readonly InputFile[], link: string): InputFile[] {
	const linkBytes = Buffer.from(link).toString('latin1');
	return files.map((f) => {
		if (f.path !== INDEX) return f;
		const page = Buffer.from(f.content).toString('latin1');
		if (!page.includes(PLACEHOLDER)) return f;
		// A function, since `$` is special in a replacement string.
		return { ...f, content: Buffer.from(page.replaceAll(PLACEHOLDER, () => linkBytes), 'latin1') };
	});
}
