// Publish checks: what is worth telling the author about an Artifact that is
// still published. Warnings only, never a refusal (refusals are input.ts and
// names.ts). Publish and update run them on index.html, the page the Link opens.

import { attr, elements, parseHtml } from './html.ts';
import { INDEX } from './input.ts';
import type { InputFile } from './repo.ts';
import { pageTitle } from './title.ts';

const PREVIEW_TAGS = ['og:title', 'og:description', 'og:url'] as const;

const isAbsolute = (url: string): boolean => /^https?:\/\//i.test(url);

// publishChecks: one warning per problem found in an Artifact's index.html.
// `link` is the Artifact's own Link, which its og:url has to be.
export function publishChecks(files: readonly InputFile[], link: string): string[] {
	const index = files.find((f) => f.path === INDEX);
	if (!index) return [];
	const name = index.origin ?? INDEX;
	const warn = (problem: string): string => `warning: ${name} ${problem}`;
	const doc = parseHtml(index.content);
	const warnings: string[] = [];

	if (!pageTitle(elements(doc, 'title'))) warnings.push(warn('has no <title>: the Artifact will show up untitled'));

	const metas = elements(doc, 'meta');
	if (!metas.some((m) => attr(m, 'name')?.toLowerCase() === 'viewport' && (attr(m, 'content') ?? '').trim())) {
		warnings.push(warn('has no viewport meta tag (<meta name="viewport" content="width=device-width, initial-scale=1">): a phone shows it zoomed out'));
	}

	const og = new Map<string, string>();
	for (const m of metas) {
		const key = (attr(m, 'property') ?? '').toLowerCase();
		const content = (attr(m, 'content') ?? '').trim();
		if (key.startsWith('og:') && content && !og.has(key)) og.set(key, content);
	}
	const missing = PREVIEW_TAGS.filter((t) => !og.has(t));
	if (missing.length) warnings.push(warn(`is missing link-preview tags: ${missing.join(', ')}`));

	const url = og.get('og:url');
	if (url !== undefined && url !== link) warnings.push(warn(`has og:url ${url}, not this Artifact's Link ${link}`));

	const image = og.get('og:image');
	if (image !== undefined && !isAbsolute(image)) {
		warnings.push(warn(`has a relative og:image (${image}): link previews need an absolute https:// URL`));
	}
	return warnings;
}
