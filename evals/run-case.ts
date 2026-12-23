// Runs one case: a fresh fake GitHub, a folder with the skill under test and the
// case's files, an agent given the request, and a verdict on what it published.
// `artdrop`, whichever copy the agent finds, reaches only the fake GitHub.
// For Linux and macOS: it needs /bin/sh.

import { spawn } from 'node:child_process';
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { addPublicSite, CLI, type World, world } from '../test/helpers.ts';
import { type Case, changesOf, seed } from './cases.ts';
import type { Answer, Ask, Harness } from './harnesses.ts';

export interface RunOptions {
	skill: string; // the skill's folder
	model?: string;
	effort?: string;
	transcript: string; // the file that gets all the harness prints
	timeoutMs?: number;
	graceMs?: number; // how long an agent told to end has before it is killed
	stop?: AbortSignal; // ends the agent early
}

export interface Verdict {
	// 'error': the agent couldn't do its work, which says nothing about the skill.
	result: 'pass' | 'fail' | 'error';
	why: string[];
	reply: string;
	seconds: number;
	costUsd?: number;
}

export async function runCase(c: Case, harness: Harness, opts: RunOptions): Promise<Verdict> {
	const started = Date.now();
	const cleanups: (() => unknown)[] = [];
	try {
		const w = await world({ after: (fn) => void cleanups.push(fn as () => unknown) });
		const publicSite = addPublicSite(w);
		seed(w.fake);
		if (c.deployFails) w.fake.deployMode = publicSite.deployMode = 'failure';
		const [mainBase, publicBase] = [w.fake.head(), publicSite.head()];

		// Its name says nothing of a test: the agent sees it.
		const folder = mkdtempSync(join(tmpdir(), 'work-'));
		cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
		cpSync(opts.skill, join(folder, harness.skillsFolder, 'artdrop'), { recursive: true });
		for (const [path, content] of Object.entries(c.files ?? {})) {
			mkdirSync(dirname(join(folder, path)), { recursive: true });
			writeFileSync(join(folder, path), content);
		}

		const ask: Ask = { prompt: c.prompt, model: opts.model ?? harness.defaultModel, effort: opts.effort };
		const { reply, error, costUsd } = await runAgent(harness, ask, folder, agentEnv(w, harness), opts);
		const why = error ? [error] : c.check({
					main: changesOf(w.fake, mainBase),
					public: changesOf(publicSite, publicBase),
					reply,
					localFile: (path) => (existsSync(join(folder, path)) ? readFileSync(join(folder, path)) : undefined),
				});
		return { result: error ? 'error' : why.length ? 'fail' : 'pass', why, reply, costUsd, seconds: Math.round((Date.now() - started) / 1000) };
	} finally {
		for (const cleanup of cleanups.reverse()) await cleanup();
	}
}

// agentEnv: this machine's environment, which the harness needs to sign in, with
// an `artdrop` ahead of any other that runs the source in the world's.
function agentEnv(w: World, harness: Harness): Record<string, string | undefined> {
	const bin = join(w.dir, 'bin');
	mkdirSync(bin);
	const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
	const vars = Object.entries(w.env).map(([name, value]) => quote(`${name}=${value}`));
	writeFileSync(join(bin, 'artdrop'), `#!/bin/sh\nexec env -i ${vars.join(' ')} "ARTDROP_SITE=$ARTDROP_SITE" ${quote(process.execPath)} ${quote(CLI)} "$@"\n`, { mode: 0o755 });
	// This machine's own gh could write to a real repo. Found by its path, it
	// still has no token and no config.
	writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "gh: not signed in" >&2\nexit 1\n', { mode: 0o755 });

	const inherited = Object.entries(process.env).filter(([name]) => !harness.dropEnv?.test(name) && !/^(GH_|GITHUB_|ARTDROP_)/.test(name));
	// An `artdrop` found by its path still gets the fake's address and token.
	const artdrop = Object.entries(w.env).filter(([name]) => name.startsWith('ARTDROP_'));
	return { ...Object.fromEntries([...inherited, ...artdrop]), GH_CONFIG_DIR: join(w.dir, 'no-gh'), PATH: [bin, process.env.PATH].filter(Boolean).join(delimiter) };
}

// runAgent: the harness's own process, its output kept in the transcript.
async function runAgent(harness: Harness, ask: Ask, cwd: string, env: Record<string, string | undefined>, opts: RunOptions): Promise<Answer> {
	const [program, ...args] = harness.command(ask);
	const timeoutMs = opts.timeoutMs ?? 10 * 60_000;
	const errors = `${opts.transcript}.stderr`;
	const [out, err] = [openSync(opts.transcript, 'w'), openSync(errors, 'w')];
	let failure: string | undefined;
	const timeout = AbortSignal.timeout(timeoutMs);
	const stop = AbortSignal.any([timeout, ...(opts.stop ? [opts.stop] : [])]);
	try {
		failure = await new Promise((resolve) => {
			// A process group of its own, so that what the agent started ends with it.
			const child = spawn(program, args, { cwd, env, stdio: ['ignore', out, err], detached: true });
			const kill = (signal: NodeJS.Signals) => {
				try {
					if (child.pid) process.kill(-child.pid, signal);
				} catch {
					// The whole group has already ended.
				}
			};
			let insist: NodeJS.Timeout | undefined;
			const end = () => {
				kill('SIGTERM');
				insist = setTimeout(kill, opts.graceMs ?? 3000, 'SIGKILL');
			};
			if (stop.aborted) end();
			else stop.addEventListener('abort', end, { once: true });
			child.on('error', (e) => resolve(`couldn't run ${program}: ${e.message}`));
			child.on('exit', (code, signal) => {
				clearTimeout(insist);
				stop.removeEventListener('abort', end);
				kill('SIGKILL');
				if (timeout.aborted) resolve(`${program} was stopped after ${timeoutMs / 1000} s`);
				else if (stop.aborted) resolve(`${program} was stopped`);
				else resolve(signal ? `${program} was ended by ${signal}` : code ? `${program} exited with ${code}` : undefined);
			});
		});
	} finally {
		closeSync(out);
		closeSync(err);
	}
	const complaint = readFileSync(errors, 'utf8').trim().split('\n').at(-1);
	if (!complaint) rmSync(errors);
	let answer: Answer | undefined;
	try {
		answer = harness.read(readFileSync(opts.transcript, 'utf8'));
	} catch (e) {
		failure ??= `can't read what ${program} printed: ${(e as Error).message}`;
	}
	if (!answer) failure ??= `${program} ended without an answer`;
	const error = [failure, answer?.error ?? (failure && complaint)].filter(Boolean).join(': ');
	return { reply: '', ...answer, error: error.trim().split('\n')[0] || undefined };
}
