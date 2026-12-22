// The Site's manifest: the file at the root of its repo (outside the Artifact
// folder, so never deployed) that says which Artifacts the Site has, their
// titles and when each last changed. Every change updates it in its own commit
// (change.ts); list reads nothing else. This module is the one place that
// knows its path, its shape and how an entry is made.

import { Failure } from './failures.ts';
import { INDEX } from './input.ts';
import type { InputFile } from './repo.ts';
import { artifactTitle } from './title.ts';

export const MANIFEST_PATH = 'artifacts.json';

// The only shape this Publisher reads and writes. Any other version is refused,
// never overwritten.
const VERSION = 1;

export interface ManifestEntry {
	title: string; // '' when the Artifact has none
	updated: string; // ISO 8601, from the clock of the machine that made the change
}

// The entries by slug. A Map: a slug may be a name every object already has
// ('constructor').
export type Manifest = ReadonlyMap<string, ManifestEntry>;

const ISO_8601 = /^\d{4}-\d{2}-\d{2}(T\S+)?$/;

// parseManifest: the entries in the file's text; a failure if it isn't a
// manifest this Publisher knows, so nothing is ever built on a misread one.
export function parseManifest(text: string): Manifest {
	const bad = (why: string) => new Failure('manifest', `${MANIFEST_PATH}${why}`);
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (e) {
		throw bad(` is not valid JSON: ${(e as Error).message}`);
	}
	if (!isObject(raw)) throw bad(' must be a JSON object');
	if (raw.version !== VERSION) throw bad(` has version ${JSON.stringify(raw.version) ?? '(none)'}: this Publisher only knows version ${VERSION}`);
	if (!isObject(raw.artifacts)) throw bad(' must have an "artifacts" object');
	return new Map(
		Object.entries(raw.artifacts).map(([slug, e]) => {
			if (!isObject(e) || typeof e.title !== 'string') throw bad(`: '${slug}' must have a "title" string`);
			const { title, updated } = e;
			if (typeof updated !== 'string' || !ISO_8601.test(updated) || Number.isNaN(Date.parse(updated))) {
				throw bad(`: '${slug}' must have an ISO 8601 "updated" date`);
			}
			return [slug, { title, updated }];
		}),
	);
}

// serialiseManifest: the file's text, slugs sorted, so a change touches only
// its own entry's lines. The entries are laid out one by one because a JSON
// object made in JavaScript puts all-digit slugs first, whatever the order.
export function serialiseManifest(manifest: Manifest): string {
	const entries = [...manifest]
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([slug, { title, updated }]) => `\t\t${JSON.stringify(slug)}: ${JSON.stringify({ title, updated }, null, '\t').replaceAll('\n', '\n\t\t')}`);
	const artifacts = entries.length === 0 ? '{}' : `{\n${entries.join(',\n')}\n\t}`;
	return `{\n\t"version": ${VERSION},\n\t"artifacts": ${artifacts}\n}\n`;
}

// setEntry: the manifest with the Artifact's entry for these files, changed now.
export function setEntry(manifest: Manifest, slug: string, files: readonly InputFile[]): Manifest {
	const index = files.find((f) => f.path === INDEX);
	return new Map(manifest).set(slug, { title: index ? artifactTitle(index.content) : '', updated: new Date().toISOString() });
}

// removeEntry: the manifest without that Artifact (none there is fine).
export function removeEntry(manifest: Manifest, slug: string): Manifest {
	const rest = new Map(manifest);
	rest.delete(slug);
	return rest;
}

function isObject(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}
