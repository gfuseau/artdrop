// list: the Site's Artifacts, newest change first, narrowed by words.

import type { Repo } from './repo.ts';
import { linkFor } from './site.ts';
import { UNTITLED } from './title.ts';

// Without `all`, list shows at most this many Artifacts.
export const LIST_CAP = 20;

export interface ArtifactRow {
	slug: string;
	title: string; // UNTITLED when it has none
	updated: string; // ISO 8601: when it last changed
	link: string;
}

export interface Listed {
	rows: ArtifactRow[]; // what to show (capped unless `all`)
	total: number; // how many Artifacts matched
}

// listArtifacts: every Artifact whose slug and title contain every word
// (ignoring case), newest change first, ties by slug.
export async function listArtifacts(repo: Repo, words: readonly string[], all: boolean): Promise<Listed> {
	const needles = words.map((w) => w.toLowerCase());
	const found = [...(await repo.readManifest())]
		.map(([slug, { title, updated }]) => ({ slug, title: title || UNTITLED, updated }))
		.filter(({ slug, title }) => needles.every((n) => `${slug} ${title}`.toLowerCase().includes(n)))
		.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated) || (a.slug < b.slug ? -1 : 1));
	// With nothing to show, the Site config isn't needed.
	if (found.length === 0) return { rows: [], total: 0 };
	const site = await repo.readSiteConfig();
	const shown = all ? found : found.slice(0, LIST_CAP);
	return { rows: shown.map((row) => ({ ...row, link: linkFor(site, row.slug) })), total: found.length };
}
