// How Cloudflare serves the Site: static files only, no code. Everything here
// follows from the Site's address, linkBase in site.config.json.

import { defineConfig } from 'cf/config';
import site from './site.config.json' with { type: 'json' };

const { host } = new URL(site.linkBase);
const free = host.endsWith('.workers.dev');

export default defineConfig({
	worker: {
		// <name>.<your-subdomain>.workers.dev, or any name behind a custom domain.
		name: free ? host.split('.')[0]! : host.replaceAll('.', '-'),
		compatibilityDate: '2026-11-04',
		assets: { htmlHandling: 'auto-trailing-slash', notFoundHandling: '404-page' },
		...(free ? { workersDev: true } : { workersDev: false, domains: [host] }),
		previewUrls: false,
	},
});
