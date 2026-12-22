// Artifact names: random slugs, the Named Link format, Reserved names, and what
// in the Artifact folder counts as an Artifact or makes a name taken. Every
// command that takes a name checks it here (checkName), and list reads the
// Artifacts from here (artifactNames).

import { randomInt } from 'node:crypto';
import { Failure, NoSuchArtifact } from './failures.ts';
import type { FolderEntry } from './repo.ts';

// Random slugs: 8 characters of a-z0-9 minus 0, o, 1, l, i (unambiguous when read aloud or retyped).
export const SLUG_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
export const SLUG_LENGTH = 8;

// A taken random slug is drawn again, at most this many times (a collision is
// already a one in ~10^11 event).
const MAX_DRAWS = 100;

export function randomSlug(): string {
	let slug = '';
	for (let i = 0; i < SLUG_LENGTH; i++) slug += SLUG_ALPHABET[randomInt(SLUG_ALPHABET.length)];
	return slug;
}

// A source of candidate slugs: the forced ones first (the tests' hook, to
// force collisions), then random ones.
export type SlugSource = () => string;
export function slugSource(forced: readonly string[] = []): SlugSource {
	const queue = [...forced];
	return () => queue.shift() ?? randomSlug();
}

// newSlug: the first candidate that is not taken.
export function newSlug(next: SlugSource, taken: (slug: string) => boolean): string {
	for (let i = 0; i < MAX_DRAWS; i++) {
		const slug = next();
		if (!taken(slug)) return slug;
	}
	throw new Failure('refused', `could not find a free random slug in ${MAX_DRAWS} draws`);
}

// --- Named Links ---------------------------------------------------------------

// A Named Link's name: lowercase letters, digits and single hyphens, none
// leading or trailing. (Every random slug also has this format.)
const NAMED_FORMAT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isNamedFormat(name: string): boolean {
	return NAMED_FORMAT.test(name);
}

// --- Reserved names ------------------------------------------------------------

// isReserved: a name the Site keeps for itself: anything starting with `_` or
// `.`, and each of the Site's own top-level files (the files, not folders, of
// the Artifact folder), with or without its extension (`/404` serves 404.html,
// `/index` redirects to `/`). `siteFiles` comes from the target branch, so the
// list is never kept anywhere else.
export function isReserved(name: string, siteFiles: readonly string[]): boolean {
	if (name.startsWith('_') || name.startsWith('.')) return true;
	return siteFiles.some((f) => name === f || name === f.replace(/\.[^.]*$/, ''));
}

// checkName: refuses a name that can't be an Artifact's. Reserved is checked
// before the format: `index.html` is better refused as reserved than as malformed.
export function checkName(name: string, siteFiles: readonly string[]): void {
	if (isReserved(name, siteFiles)) throw new Failure('refused', `'${name}' is reserved for the Site's own files: pick another name`);
	if (!isNamedFormat(name)) throw new Failure('refused', `'${name}' is not a valid name: use lowercase letters, digits and single hyphens`);
}

// --- What is in the Artifact folder --------------------------------------------

// siteFiles: the Site's own top-level files, the source of the Reserved names.
export function siteFiles(entries: readonly FolderEntry[]): string[] {
	return entries.filter((e) => e.kind === 'file').map((e) => e.name);
}

// artifactNames: every Artifact: a folder in the Artifact folder whose name is
// not Reserved. The one notion of "an Artifact" update, delete, get and list share.
export function artifactNames(entries: readonly FolderEntry[]): string[] {
	const files = siteFiles(entries);
	return entries.filter((e) => e.kind === 'folder' && !isReserved(e.name, files)).map((e) => e.name);
}

// checkExisting: the name must be an Artifact now (update, delete and get):
// refuses a Reserved or malformed name, and a name no Artifact has.
export function checkExisting(name: string, entries: readonly FolderEntry[]): void {
	checkName(name, siteFiles(entries));
	if (!artifactNames(entries).includes(name)) throw new NoSuchArtifact(name);
}

// isTaken: anything already at that name (an Artifact, a Site file, any other
// entry): a new Artifact can't go there.
export function isTaken(entries: readonly FolderEntry[], name: string): boolean {
	return entries.some((e) => e.name === name);
}
