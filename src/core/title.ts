// An Artifact's title: the text of the first <title> of its index.html. The one
// place that reads it: publish and update warn when it is missing (checks.ts)
// and record it in the Site's manifest (manifest.ts), which list shows.

import { elements, parseHtml, text } from './html.ts';
import type { Element } from './html.ts';

// The title a list shows for an Artifact without one.
export const UNTITLED = '(untitled)';

// pageTitle: the same reading for a page already parsed (checks.ts).
export function pageTitle(titles: readonly Element[]): string {
	const first = titles[0];
	return first ? text(first).replace(/\s+/g, ' ').trim() : '';
}

// artifactTitle: the first <title>'s text (the tag in any case, with or without
// attributes, its text over any number of lines), whitespace collapsed and
// trimmed. '' when there is none or it is blank.
export function artifactTitle(html: Uint8Array | string): string {
	return pageTitle(elements(parseHtml(html), 'title'));
}
