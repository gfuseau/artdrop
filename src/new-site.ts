// `artdrop new-site <dir> <address>`: writes the Starter kit bundled with this
// Publisher (site-kit/), the files a new Site begins with, set to its address.
// It needs no Site and no token, and puts nothing online: README.md, Quick
// start, says what comes next.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { place, prepareTarget } from './core/output.ts';
import type { InputFile } from './core/repo.ts';
import { SITE_CONFIG_PATH } from './core/site.ts';
import { UsageError } from './usage-error.ts';

// Beside this file's own folder, both in a checkout (src/) and once compiled (dist/).
const KIT = join(import.meta.dirname, '..', 'site-kit');

// newSite: puts the Starter kit in `dir`, a new or empty folder, and returns
// its absolute path.
export async function newSite(dir: string, address: string): Promise<string> {
	// An unset shell variable, most likely: it would mean the current folder.
	if (dir === '') throw new UsageError('<dir>: a folder has a name');
	const linkBase = `https://${hostOf(address)}`;
	const target = await prepareTarget(dir);
	const entries = await readdir(KIT, { recursive: true, withFileTypes: true });
	const files: InputFile[] = await Promise.all(
		entries.filter((e) => e.isFile()).map(async (e) => {
			const path = join(e.parentPath, e.name);
			return { path: path.slice(KIT.length + 1), content: await readFile(path) };
		}),
	);
	const config = files.find((f) => f.path === SITE_CONFIG_PATH)!;
	config.content = Buffer.from(`${JSON.stringify({ ...JSON.parse(config.content.toString()), linkBase }, null, '\t')}\n`);
	await place(target, files);
	return target;
}

const LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
// The last part starts with a letter: an IP address has none.
const HOST = new RegExp(`^(${LABEL}\\.)+(?=[a-z])${LABEL}$`);

// hostOf: the host of a Site's address, given with or without https://.
function hostOf(address: string): string {
	const refuse = (why: string) => new UsageError(`'${address}' can't be a Site's address: ${why}`);
	const host = address.toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
	if (host.includes('://')) throw refuse('it is always https://');
	if (/[/:?#]/.test(host)) throw refuse('give the host alone, without a path or a port');
	if (!HOST.test(host)) throw refuse('give one like pages.your-subdomain.workers.dev or pages.example.com');
	if (/(^|\.)workers\.dev$/.test(host) && host.split('.').length !== 4) {
		throw refuse('a free one is <name>.<your-subdomain>.workers.dev, with the subdomain of your Cloudflare account');
	}
	return host;
}
