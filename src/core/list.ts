// list: the Site's Artifacts, newest change first, narrowed by words.

import { artifactNames } from './names.ts';
import type { Repo } from './repo.ts';
import { artifactTitle, UNTITLED } from './title.ts';

// Without `all`, list shows at most this many Artifacts.
export const LIST_CAP = 20;

export interface ArtifactRow {
	slug: string;
	title: string; // UNTITLED when it has none
	updated: string; // YYYY-MM-DD, or '-' when unknown
}

export interface Listed {
	rows: ArtifactRow[]; // what to show (capped unless `all`)
	total: number; // how many Artifacts matched
}

// listArtifacts: every Artifact whose slug and title contain every word
// (ignoring case), newest change first, ties by slug.
export async function listArtifacts(repo: Repo, words: readonly string[], all: boolean): Promise<Listed> {
	const { entries, indexHtml, updated } = await repo.listing();
	const needles = words.map((w) => w.toLowerCase());
	const found = artifactNames(entries).flatMap((slug) => {
		const title = artifactTitle(indexHtml.get(slug) ?? '') || UNTITLED;
		const haystack = `${slug} ${title}`.toLowerCase();
		if (!needles.every((n) => haystack.includes(n))) return [];
		const when = updated.get(slug);
		return [{ slug, title, when: when ? Date.parse(when) : 0, updated: when ? new Date(when).toISOString().slice(0, 10) : '-' }];
	});
	found.sort((a, b) => b.when - a.when || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
	const rows = found.map(({ slug, title, updated }) => ({ slug, title, updated }));
	return { rows: all ? rows : rows.slice(0, LIST_CAP), total: rows.length };
}
