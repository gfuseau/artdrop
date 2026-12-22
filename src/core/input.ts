// Input rules: what can become an Artifact's files, over the files already
// read (the CLI reads them: src/input-files.ts). A folder needs a
// top-level index.html, its Media beside it; no file may be named like a secret
// or be over the Site's size limit. Every check runs before anything is
// committed.

import { basename } from 'node:path';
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

// Names of files that usually hold a secret (a token, a password, a private
// key), in any case.
const SENSITIVE_NAMES = [
	/^\.env(\.|$)/i, // .env, .env.*
	/^\.(npmrc|pypirc|netrc)$/i,
	/^credentials/i,
	/^id_(rsa|ed25519|dsa)$/i,
	/\.(pem|key|p12|pfx)$/i,
];

// checkNames: refuses the first file named like a secret, naming it: once
// committed it stays in the Site's git history, even after a Delete. Its origin
// counts too: a single file is published as index.html whatever its name was.
export function checkNames(files: readonly InputFile[]): void {
	const sensitive = (path: string): boolean => SENSITIVE_NAMES.some((re) => re.test(basename(path)));
	const bad = files.find((f) => sensitive(f.path) || (f.origin !== undefined && sensitive(f.origin)));
	if (bad) throw new Failure('refused', `refusing ${bad.origin ?? bad.path}: a file with this name usually holds a secret, and would stay in the Site's git history`);
}

// checkSizes: refuses the first file over the Site's per-file limit (a file
// exactly at the limit is accepted), naming it.
export function checkSizes(files: readonly InputFile[], site: SiteConfig): void {
	const max = site.maxFileMiB * 1024 * 1024;
	const big = files.find((f) => f.content.byteLength > max);
	if (big) throw new Failure('refused', `refusing ${big.origin ?? big.path}: it is over ${site.maxFileMiB} MiB`);
}
