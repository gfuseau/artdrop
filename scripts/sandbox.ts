// Tries the CLI by hand without touching anything real: `pnpm run sandbox
// <command>` runs one artdrop command from the source, and with no command it is
// a shell with `artdrop` in it, for several on the same Site. As in the tests,
// GitHub is the fake one, and HOME, the config and the tokens are temporary: all
// of it is gone at the end. It starts with one Site, 'main', with no Artifacts.
// For Linux and macOS: it needs /bin/sh.

import { spawn } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { delimiter, join } from 'node:path';
import { CLI, world } from '../test/helpers.ts';

const cleanups: (() => unknown)[] = [];
const w = await world({ after: (fn) => void cleanups.push(fn as () => unknown) });

try {
	process.exitCode = await run(process.argv.slice(2));
} finally {
	for (const cleanup of cleanups) await cleanup();
}

// run: the command, or a shell if there is none; its exit code.
async function run(args: string[]): Promise<number> {
	const bin = join(w.dir, 'bin');
	mkdirSync(bin);
	// Node by its own path: a version manager's `node` may need the real HOME.
	symlinkSync(process.execPath, join(bin, 'node'));
	symlinkSync(CLI, join(bin, 'artdrop'));
	// This machine's own gh could hand over a real token.
	writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
	console.error(`sandbox: the Site 'main' is ${w.fake.owner}/${w.fake.repo} on a fake GitHub; nothing here is real`);

	const shell = args.length === 0;
	const child = spawn(shell ? '/bin/sh' : join(bin, 'artdrop'), args, {
		// Where the user is: pnpm runs scripts from the checkout's root.
		cwd: process.env.INIT_CWD ?? process.cwd(),
		env: { ...w.env, PATH: [bin, process.env.PATH].filter(Boolean).join(delimiter), TERM: process.env.TERM ?? 'dumb' },
		stdio: 'inherit',
	});
	// The sandbox outlives its command, to clean up. A terminal sends Ctrl-C to
	// both; any other signal is passed on (a shell at a prompt ignores SIGTERM).
	process.on('SIGINT', () => {});
	for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, () => child.kill(shell ? 'SIGHUP' : signal));
	return new Promise((resolve, reject) => {
		child.on('error', reject);
		child.on('close', (code, signal) => resolve(code ?? 128 + constants.signals[signal!]));
	});
}
