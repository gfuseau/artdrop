// Tries the CLI by hand without touching anything real: `pnpm run sandbox
// <command>` runs one artdrop command from the source, and with no command it is
// a shell with `artdrop` in it, for several on the same Site. As in the tests,
// GitHub is the fake one, and HOME, the config and the tokens are temporary: all
// of it is gone at the end. It starts with one Site, 'main', with no Artifacts.

import { spawn } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { CLI, world } from '../test/helpers.ts';

const cleanups: (() => unknown)[] = [];
const w = await world({ after: (fn) => void cleanups.push(fn as () => unknown) });

// Node by its own path: a version manager's `node` may need the real HOME.
const bin = join(w.dir, 'bin');
mkdirSync(bin);
symlinkSync(process.execPath, join(bin, 'node'));
writeFileSync(join(bin, 'artdrop'), `#!/bin/sh\nexec '${process.execPath}' '${CLI}' "$@"\n`, { mode: 0o755 });

const args = process.argv.slice(2);
const [program, given] = args.length > 0 ? [join(bin, 'artdrop'), args] : ['/bin/sh', []];
console.error(`sandbox: the Site 'main' is ${w.fake.owner}/${w.fake.repo} on a fake GitHub; nothing here is real`);

// Ctrl-C is the command's to handle; the sandbox stays to clean up.
process.on('SIGINT', () => {});
const child = spawn(program, given, {
	// Where the user is: pnpm runs scripts from the checkout's root.
	cwd: process.env.INIT_CWD ?? process.cwd(),
	env: { ...w.env, PATH: [bin, process.env.PATH].join(delimiter), TERM: process.env.TERM ?? 'dumb' },
	stdio: 'inherit',
});
process.exitCode = await new Promise<number>((resolve, reject) => {
	child.on('error', reject);
	child.on('close', (code) => resolve(code ?? 1));
});
for (const cleanup of cleanups) await cleanup();
