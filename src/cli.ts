#!/usr/bin/env node
// artdrop: the Publisher's command line.
//   artdrop publish <file|dir|-> [name]   (-: the page on stdin)
//   artdrop update <slug> <file|dir>
//   artdrop get <slug> <dir>
//   artdrop delete <slug>
//   artdrop list [words...] [--all]
//   artdrop status
//   artdrop setup
// Each takes --site <name>: the Site it targets (config.ts, targetSite), or
// for setup the one it saves. None takes a token (refuseToken).
// Parses arguments, reads the input files, calls the Publisher core and prints
// the result. The contract agents rely on: on success the Link is the last
// stdout line; warnings and failures go to stderr, prefixed `artdrop:`; the
// exit code says how it ended (EXIT below).

import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { ENV, foundToken, loadConfig, targetSites } from './config.ts';
import { DeployUnconfirmed, Failure, NoSuchArtifact, type Unconfirmed } from './core/failures.ts';
import { listArtifacts } from './core/list.ts';
import { slugSource } from './core/names.ts';
import { type Context, get, publish, remove, update } from './core/publisher.ts';
import { undoAll } from './core/output.ts';
import { GitHub } from './github.ts';
import { readInput, readStdin } from './input-files.ts';
import { setup, type SetupFlags } from './setup.ts';
import { publicNotice, reportLines, reportOn, type SiteReport } from './status.ts';
import { UsageError } from './usage-error.ts';

// Exit codes: 0 done; 2 nothing was attempted (wrong arguments, or a Publisher
// config that is malformed or lacks the Site: the `config` failure); 1 any other failure, and anything
// unexpected (a bug).
export const EXIT = {
	ok: 0,
	failure: 1,
	usage: 2,
	unexpected: 1,
} as const;

interface Command {
	// Positional arguments, as shown in the usage line.
	usage: string;
	minArgs: number;
	maxArgs: number;
	// The command's own options (none by default).
	options?: ParseArgsOptionsConfig;
	run(args: string[], flags: Record<string, unknown>): Promise<Result>;
}

// What a command that ran to its end gives; one that failed throws instead.
interface Result {
	// The lines for stdout. After a change the last is the Link; after get, a path.
	lines: string[];
	// The exit code: EXIT.ok by default.
	code?: number;
}

// The option of every command that targets a Site.
const SITE_OPTION = { site: { type: 'string' } } satisfies ParseArgsOptionsConfig;

const COMMANDS: Record<string, Command> = {
	publish: {
		usage: 'publish <file|dir|-> [name] [--site <name>]',
		minArgs: 1,
		maxArgs: 2,
		options: SITE_OPTION,
		async run([input, name], flags) {
			const files = input === '-' ? await readStdin() : await readInput(input!);
			const { link } = await publish(await context(flags), files, name);
			return { lines: [link] };
		},
	},
	update: {
		usage: 'update <slug> <file|dir> [--site <name>]',
		minArgs: 2,
		maxArgs: 2,
		options: SITE_OPTION,
		async run([slug, input], flags) {
			const files = await readInput(input!);
			const { link } = await update(await context(flags), slug!, files);
			return { lines: [link] };
		},
	},
	get: {
		usage: 'get <slug> <dir> [--site <name>]',
		minArgs: 2,
		maxArgs: 2,
		options: SITE_OPTION,
		async run([slug, dir], flags) {
			return { lines: [await get(await context(flags), slug!, dir!)] };
		},
	},
	delete: {
		usage: 'delete <slug> [--site <name>]',
		minArgs: 1,
		maxArgs: 1,
		options: SITE_OPTION,
		async run([slug], flags) {
			const { link } = await remove(await context(flags), slug!);
			return { lines: [`deleted ${slug}`, link] };
		},
	},
	list: {
		usage: 'list [words...] [--all] [--site <name>]',
		minArgs: 0,
		maxArgs: Infinity,
		options: { ...SITE_OPTION, all: { type: 'boolean' } },
		async run(words, flags) {
			const { repo } = await context(flags);
			const { rows, total } = await listArtifacts(repo, words, flags.all === true);
			if (total === 0) return { lines: [words.length > 0 ? 'no Artifacts match' : 'no Artifacts yet'] };
			const lines = rows.map((r) => `${r.slug} · ${r.title} · ${new Date(r.updated).toISOString().slice(0, 10)}`);
			if (total > rows.length) lines.push(`showing ${rows.length} of ${total}`);
			return { lines };
		},
	},
	status: {
		usage: 'status [--site <name>]',
		minArgs: 0,
		maxArgs: 0,
		options: SITE_OPTION,
		async run(_args, flags) {
			const reports: SiteReport[] = [];
			for (const site of targetSites(flags.site as string | undefined)) reports.push(await reportOn(site));
			return printReports(reports);
		},
	},
	setup: {
		usage: 'setup [--site <name>] [--repo <owner/repo>] [--branch <branch>] [--default] [--token-stdin] [--shared-token]',
		minArgs: 0,
		maxArgs: 0,
		options: {
			...SITE_OPTION,
			repo: { type: 'string' },
			branch: { type: 'string' },
			default: { type: 'boolean' },
			'token-stdin': { type: 'boolean' },
			'shared-token': { type: 'boolean' },
		},
		async run(_args, flags) {
			const done = await setup(flags as SetupFlags);
			if (!done) {
				printErr('setup cancelled: nothing saved');
				return { lines: [], code: EXIT.failure };
			}
			for (const warning of done.warnings) printErr(warning);
			const result = printReports([done.report]);
			const { site, ok } = done.report;
			if (!ok) printErr(`the Site and its token stay saved: once that is fixed, check again with 'artdrop status --site ${site}'`);
			return result;
		},
	},
};

function usageLine(cmd?: string): string {
	const usages = cmd ? [COMMANDS[cmd]!.usage] : Object.values(COMMANDS).map((c) => c.usage);
	return `usage: artdrop ${usages.join(' | ')}`;
}

// refuseToken: a token given as an option of any command is refused, without
// repeating it: other users could read it in the list of processes, and it
// stays in the shell's history. setup's own --token-stdin and --shared-token
// carry none.
function refuseToken(argv: string[]): void {
	const end = argv.indexOf('--');
	const options = end === -1 ? argv : argv.slice(0, end);
	if (options.some((a) => /^--?([\w-]+-)?token(-stdin)?(=|$)/i.test(a) && a !== '--token-stdin' && a !== '--shared-token')) {
		throw new UsageError(`a token is never taken as an option, where other users and the shell history can see it: pipe it to 'artdrop setup --token-stdin', or set ${ENV.token}`);
	}
}

// printReports: the reports for stdout, a blank line between two. A public
// repository's notice and the Sites that failed a check go to stderr.
function printReports(reports: SiteReport[]): Result {
	for (const report of reports) {
		const notice = publicNotice(report);
		if (notice) printErr(notice);
	}
	for (const { site, ok } of reports) if (!ok) printErr(`a check failed for the Site '${site}'`);
	return {
		lines: reports.flatMap((report, i) => (i === 0 ? reportLines(report) : ['', ...reportLines(report)])),
		code: reports.every((r) => r.ok) ? EXIT.ok : EXIT.failure,
	};
}

// context: what the core needs to act on the target Site.
async function context(flags: Record<string, unknown>): Promise<Context> {
	const config = loadConfig(flags.site as string | undefined);
	const { token } = await foundToken(config.site);
	const repo = new GitHub({ ...config, token });
	return { repo, poll: config.poll, slugs: slugSource(config.forcedSlugs), warn: printErr, getFault: config.getFault };
}

async function main(argv: string[]): Promise<number> {
	try {
		refuseToken(argv);
		const [name, ...rest] = argv;
		if (name === undefined || name.startsWith('-')) throw new UsageError(usageLine());
		const cmd = COMMANDS[name];
		if (!cmd) throw new UsageError(`unknown command: ${name}\n${usageLine()}`);
		let parsed;
		try {
			parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: cmd.options ?? {} });
		} catch (e) {
			// parseArgs rejects unknown options with a TypeError carrying this code.
			if ((e as NodeJS.ErrnoException).code?.startsWith('ERR_PARSE_ARGS_')) throw new UsageError(`${(e as Error).message}\n${usageLine(name)}`);
			throw e;
		}
		const args = parsed.positionals;
		if (args.length < cmd.minArgs || args.length > cmd.maxArgs) throw new UsageError(usageLine(name));
		const { lines, code = EXIT.ok } = await cmd.run(args, parsed.values);
		for (const line of lines) process.stdout.write(`${line}\n`);
		return code;
	} catch (e) {
		if (e instanceof UsageError) {
			printErr(e.message);
			return EXIT.usage;
		}
		if (e instanceof Failure) {
			printErr(failureMessage(e));
			return e.kind === 'config' ? EXIT.usage : EXIT.failure;
		}
		printErr(`unexpected error: ${(e as Error).stack ?? e}`);
		return EXIT.unexpected;
	}
}

// failureMessage: a failure as a person reads it, with what to do next where
// the next step is a command.
function failureMessage(e: Failure): string {
	if (e instanceof NoSuchArtifact) return `${e.message}: see 'artdrop list'`;
	if (e instanceof DeployUnconfirmed) return unconfirmedMessage(e.facts);
	return e.message;
}

// unconfirmedMessage: why, then the Link (stdout carries it only once live),
// then: don't run the command again (publish would make a second Artifact; an
// update with the same content commits nothing, so deploys nothing; delete has
// nothing left to delete). The safe retry is the newest deploy run on the
// branch: every run deploys its commit's whole Site, so re-running an older one
// would take newer changes down again.
function unconfirmedMessage({ verb, link, reason, workflow, branch }: Unconfirmed): string {
	const state =
		verb === 'delete'
			? `${link} stops working once a deploy succeeds. Don't run delete again.`
			: `not confirmed live: ${link}. Don't run ${verb} again.`;
	const retry =
		`the next deploy of ${branch} makes it ${verb === 'delete' ? 'take effect' : 'live'}. ` +
		`To retry now, re-run the newest ${workflow} run on ${branch} ` +
		`(gh run list --workflow ${workflow} --branch ${branch} --limit 1, then gh run rerun <id>), ` +
		`never an older one: it would deploy an older Site.`;
	return [reason, state, retry].join('\n');
}

function printErr(message: string): void {
	for (const line of message.split('\n')) process.stderr.write(`artdrop: ${line}\n`);
}

// An interrupted get removes what it already wrote (output.ts).
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
	process.on(signal, () => {
		undoAll();
		process.exit(code);
	});
}

process.exitCode = await main(process.argv.slice(2));
