// Reading an HTML page the way a browser does: the one place the parser is
// used. title.ts and checks.ts read through it.

import { parse } from 'parse5';
import type { DefaultTreeAdapterMap } from 'parse5';

export type Element = DefaultTreeAdapterMap['element'];
type Node = DefaultTreeAdapterMap['childNode'];

const HTML_NS = 'http://www.w3.org/1999/xhtml';

export function parseHtml(html: Uint8Array | string): DefaultTreeAdapterMap['document'] {
	return parse(typeof html === 'string' ? html : new TextDecoder().decode(html));
}

// elements: every HTML element named `tag` (lowercase), in document order. SVG's
// own <title> and the like are not HTML elements and are left out.
export function elements(root: { childNodes: Node[] }, tag: string): Element[] {
	const found: Element[] = [];
	const visit = (n: { childNodes?: Node[] }): void => {
		for (const c of n.childNodes ?? []) {
			if ('tagName' in c) {
				if (c.tagName === tag && c.namespaceURI === HTML_NS) found.push(c);
				visit(c);
				if (c.tagName === 'template' && 'content' in c) visit((c as { content: { childNodes: Node[] } }).content);
			}
		}
	};
	visit(root);
	return found;
}

export function attr(el: Element, name: string): string | undefined {
	return el.attrs.find((a) => a.name === name)?.value;
}

// text: an element's text, without its child elements' markup.
export function text(el: Element): string {
	return el.childNodes.map((c) => ('value' in c ? c.value : '')).join('');
}
