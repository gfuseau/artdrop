// list: the Site's Artifacts, newest change first, narrowed by words.

import type { Repo } from './repo.ts';
import { UNTITLED } from './title.ts';

// Without `all`, list shows at most this many Artifacts.
export const LIST_CAP = 20;

export interface ArtifactRow {
	slug: string;
	title: string; // UNTITLED when it has none
	updated: string; // ISO 8601: when it last changed
}

export interface Listed {
	rows: ArtifactRow[]; // what to show (capped unless `all`)
	total: number; // how many Artifacts matched
}

// listArtifacts: every Artifact whose slug and title contain every word
// (ignoring case), newest change first, ties by slug.
export async function listArtifacts(repo: Repo, words: readonly string[], all: boolean): Promise<Listed> {
	const needles = words.map((w) => w.toLowerCase());
	const rows = [...(await repo.readManifest())]
		.map(([slug, { title, updated }]) => ({ slug, title: title || UNTITLED, updated }))
		.filter(({ slug, title }) => needles.every((n) => `${slug} ${title}`.toLowerCase().includes(n)))
		.sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated) || (a.slug < b.slug ? -1 : 1));
	return { rows: all ? rows : rows.slice(0, LIST_CAP), total: rows.length };
}
