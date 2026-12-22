// Site facts, as the Site declares them in its config file at the root of the
// target branch. The GitHub adapter reads the file; this module is the one
// place that knows its shape and what follows from it (Links, folder paths).

import { Failure } from './failures.ts';

// Where the Site config file lives in the Site's repo.
export const SITE_CONFIG_PATH = 'site.config.json';

export interface SiteConfig {
	// Every Link is `<linkBase>/<slug>/` (no trailing slash here).
	linkBase: string;
	// The folder deployed as the Site: one sub-folder per Artifact.
	artifactFolder: string;
	// No file of an Artifact (Media included) may be larger than this.
	maxFileMiB: number;
	// The workflow file (in .github/workflows) whose run on the branch deploys it.
	deployWorkflow: string;
}

export function parseSiteConfig(text: string): SiteConfig {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (e) {
		throw new Failure('site-config', `${SITE_CONFIG_PATH} is not valid JSON: ${(e as Error).message}`);
	}
	const o = (raw ?? {}) as Record<string, unknown>;
	const str = (key: keyof SiteConfig): string => {
		const v = o[key];
		if (typeof v !== 'string' || v === '') throw new Failure('site-config', `${SITE_CONFIG_PATH}: "${key}" must be a non-empty string`);
		return v;
	};
	const linkBase = str('linkBase');
	if (!/^https:\/\/[^/]+$/.test(linkBase)) throw new Failure('site-config', `${SITE_CONFIG_PATH}: "linkBase" must be https://<host>, no path or trailing slash`);
	const artifactFolder = str('artifactFolder');
	if (artifactFolder.startsWith('/') || artifactFolder.endsWith('/')) throw new Failure('site-config', `${SITE_CONFIG_PATH}: "artifactFolder" must be a relative path without a trailing slash`);
	const maxFileMiB = o.maxFileMiB;
	if (typeof maxFileMiB !== 'number' || !(maxFileMiB > 0)) throw new Failure('site-config', `${SITE_CONFIG_PATH}: "maxFileMiB" must be a positive number`);
	return { linkBase, artifactFolder, maxFileMiB, deployWorkflow: str('deployWorkflow') };
}

export function linkFor(site: SiteConfig, slug: string): string {
	return `${site.linkBase}/${slug}/`;
}
