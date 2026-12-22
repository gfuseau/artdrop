// The Publisher's module boundaries, checked from the import lines alone
// (ADR 0001). `pnpm run lint` runs it; CI runs it beside the type check and
// the tests.
//
// - src/core/ is the Publisher core: it imports only other core files, Node's
//   built-ins and parse5, so a future MCP server can call it unchanged.
// - test/ drives the CLI as a separate process: from src/ it imports only
//   src/config.ts (env var names, the Publisher config and where it is stored).

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const core = join(root, 'src', 'core');
const src = join(root, 'src');
const config = join(src, 'config.ts');

const files = (dir: string): string[] =>
	readdirSync(dir, { recursive: true, encoding: 'utf8' })
		.filter((f) => f.endsWith('.ts'))
		.map((f) => join(dir, f));

// Every module specifier: import/export … from '…', import '…', import('…').
const specifiers = (text: string): string[] =>
	[...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);

const problems: string[] = [];
const report = (file: string, spec: string, rule: string) =>
	problems.push(`${relative(root, file)}: imports '${spec}': ${rule}`);

for (const file of files(core)) {
	for (const spec of specifiers(readFileSync(file, 'utf8'))) {
		if (spec.startsWith('node:') || spec === 'parse5') continue;
		if (spec.startsWith('.') && resolve(dirname(file), spec).startsWith(core + '/')) continue;
		report(file, spec, 'the core imports only core files, node:* and parse5');
	}
}

for (const file of files(join(root, 'test'))) {
	for (const spec of specifiers(readFileSync(file, 'utf8'))) {
		if (!spec.startsWith('.')) continue;
		const target = resolve(dirname(file), spec);
		if (target.startsWith(src + '/') && target !== config) {
			report(file, spec, 'tests run the CLI as a process; from src/ they import only src/config.ts');
		}
	}
}

if (problems.length) {
	console.error(problems.join('\n'));
	process.exit(1);
}
console.log('module boundaries: ok');
