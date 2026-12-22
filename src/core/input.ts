// Input rules: what can become an Artifact's files, over the files already
// read (the CLI reads them from disk: src/input-files.ts). A folder needs a
// top-level index.html, its Media beside it; no file may be over the Site's
// size limit. Every check runs before anything is committed.

import { Failure } from './failures.ts';
import type { InputFile } from './repo.ts';
import type { SiteConfig } from './site.ts';

// The page every Artifact must have, at the top of its folder.
export const INDEX = 'index.html';

// requireIndex: refuses files without a top-level index.html. `from` names
// where they came from (the folder as given).
export function requireIndex(files: readonly InputFile[], from: string): void {
	if (!files.some((f) => f.path === INDEX)) throw new Failure('refused', `${from} has no top-level ${INDEX}: an Artifact folder needs one`);
}

// checkSizes: refuses the first file over the Site's per-file limit (a file
// exactly at the limit is accepted), naming it.
export function checkSizes(files: readonly InputFile[], site: SiteConfig): void {
	const max = site.maxFileMiB * 1024 * 1024;
	const big = files.find((f) => f.content.byteLength > max);
	if (big) throw new Failure('refused', `refusing ${big.origin ?? big.path}: it is over ${site.maxFileMiB} MiB`);
}
