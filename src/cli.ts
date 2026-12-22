#!/usr/bin/env node
// artdrop: the Publisher's command line.
//   artdrop publish <file|dir|-> [name]   (-: the page on stdin)
//   artdrop update <slug> <file|dir>
//   artdrop get <slug> <dir>
//   artdrop delete <slug>
//   artdrop list [words...] [--all]
//   artdrop status
//   artdrop setup
//   artdrop skill install
// Each but the last takes --site <name>: the Site it targets (config.ts, targetSite), or
// for setup the one it saves. None takes a token (refuseToken).
// Parses arguments, reads the input files, calls the Publisher core and prints
// the result. The contract agents rely on: on success the Link is the last
// stdout line; warnings and failures go to stderr, prefixed `artdrop:`; the
// exit code says how it ended (EXIT below).
//
// With --json (every command but setup and skill install), stdout is one JSON object instead, its
// fields listed in README.md, and it holds the warnings. The exit codes are the
// same. A command that fails prints no object, and stderr is as without --json;
// only status, when a check fails, still prints its own.

import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { ENV, foundToken, loadConfig, type PublisherConfig, targetSites } from './config.ts';
import { DeployUnconfirmed, Failure, NoSuchArtifact, type Unconfirmed } from './core/failures.ts';
import { listArtifacts } from './core/list.ts';
import { slugSource } from './core/names.ts';
import { type Context, get, publish, remove, update } from './core/publisher.ts';
import { undoAll } from './core/output.ts';
import { GitHub } from './github.ts';
import { readInput, readStdin } from './input-files.ts';
import { setup, type SetupFlags } from './setup.ts';
import { installSkill } from './skill.ts';
import { publicNotice, reportJson, reportLines, reportOn, type SiteReport } from './status.ts';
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
	// The lines for stdout. After a change the last is the Link; after get and
	// skill install, a path.
	lines: string[];
	// The object for stdout instead of the lines, under --json.
	json?: object;
	// The exit code: EXIT.ok by default.
	code?: number;
}

// The option of every command that targets a Site.
const SITE_OPTION = { site: { type: 'string' } } satisfies ParseArgsOptionsConfig;
// Those of every command that also gives a `json` result.
const OPTIONS = { ...SITE_OPTION, json: { type: 'boolean' } } satisfies ParseArgsOptionsConfig;

// By name; a name of two words is a command and its subcommand.
const COMMANDS: Record<string, Command> = {
	publish: {
		usage: 'publish <file|dir|-> [name] [--site <name>] [--json]',
		minArgs: 1,
		maxArgs: 2,
		options: OPTIONS,
		async run([input, name], flags) {
			const config = configOf(flags);
			const files = input === '-' ? await readStdin() : await readInput(input!);
			const { site, ...ctx } = await context(flags, config);
			const { slug, link } = await publish(ctx, files, name);
			return { lines: [link], json: { site, slug, link, warnings: heldWarnings } };
		},
	},
	update: {
		usage: 'update <slug> <file|dir> [--site <name>] [--json]',
		minArgs: 2,
		maxArgs: 2,
		options: OPTIONS,
		async run([slug, input], flags) {
			const config = configOf(flags);
			const files = await readInput(input!);
			const { site, ...ctx } = await context(flags, config);
			const { link, changed } = await update(ctx, slug!, files);
			// The object says it by `changed`.
			if (!changed && !flags.json) printErr(`nothing changed in '${slug}': no commit, nothing to deploy`);
			return { lines: [link], json: { site, slug, link, changed, warnings: heldWarnings } };
		},
	},
	get: {
		usage: 'get <slug> <dir> [--site <name>] [--json]',
		minArgs: 2,
		maxArgs: 2,
		options: OPTIONS,
		async run([slug, dir], flags) {
			const { site, ...ctx } = await context(flags);
			const path = await get(ctx, slug!, dir!);
			return { lines: [path], json: { site, slug, dir: path } };
		},
	},
	delete: {
		usage: 'delete <slug> [--site <name>] [--json]',
		minArgs: 1,
		maxArgs: 1,
		options: OPTIONS,
		async run([slug], flags) {
			const { site, ...ctx } = await context(flags);
			const { link } = await remove(ctx, slug!);
			return { lines: [`deleted ${slug}`, link], json: { site, slug, link } };
		},
	},
	list: {
		usage: 'list [words...] [--all] [--site <name>] [--json]',
		minArgs: 0,
		maxArgs: Infinity,
		options: { ...OPTIONS, all: { type: 'boolean' } },
		async run(words, flags) {
			const { site, repo } = await context(flags);
			const { rows, total } = await listArtifacts(repo, words, flags.all === true);
			const json = { site, total, rows };
			if (total === 0) return { lines: [words.length > 0 ? 'no Artifacts match' : 'no Artifacts yet'], json };
			const lines = rows.map((r) => `${r.slug} · ${r.title} · ${new Date(r.updated).toISOString().slice(0, 10)} · ${r.link}`);
			if (total > rows.length) lines.push(`showing ${rows.length} of ${total}`);
			return { lines, json };
		},
	},
	status: {
		usage: 'status [--site <name>] [--json]',
		minArgs: 0,
		maxArgs: 0,
		options: OPTIONS,
		async run(_args, flags) {
			const reports: SiteReport[] = [];
			for (const site of targetSites(flags.site as string | undefined)) reports.push(await reportOn(site));
			return resultOf(reports, flags.json === true);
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
			const result = resultOf([done.report], false);
			const { site, ok } = done.report;
			if (!ok) printErr(`the Site and its token stay saved: once that is fixed, check again with 'artdrop status --site ${site}'`);
			return result;
		},
	},
	'skill install': {
		usage: 'skill install [--target <dir>] [--force]',
		minArgs: 0,
		maxArgs: 0,
		options: { target: { type: 'string' }, force: { type: 'boolean' } },
		async run(_args, flags) {
			const target = flags.target as string | undefined;
			// An unset shell variable, most likely: it would mean the current folder.
			if (target === '') throw new UsageError('--target: a folder has a name');
			return { lines: [await installSkill(target, flags.force === true)] };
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

// resultOf: the result of a command that ends with these reports, a blank line
// between two. It prints none of them, but says on stderr which Sites failed a
// check and which are public (a warning of the object under --json).
function resultOf(reports: SiteReport[], inJson: boolean): Result {
	const notices = reports.map(publicNotice).filter((notice) => notice !== undefined);
	if (!inJson) for (const notice of notices) printErr(notice);
	for (const { site, ok } of reports) if (!ok) printErr(`a check failed for the Site '${site}'`);
	const ok = reports.every((r) => r.ok);
	return {
		lines: reports.flatMap((report, i) => (i === 0 ? reportLines(report) : ['', ...reportLines(report)])),
		json: { ok, sites: reports.map(reportJson), warnings: notices },
		code: ok ? EXIT.ok : EXIT.failure,
	};
}

// The warnings of a --json command: they go in its object, or to stderr once it
// fails and there is no object.
const heldWarnings: string[] = [];

function printWarning(message: string): void {
	printErr(`warning: ${message}`);
}

function releaseWarnings(): void {
	for (const message of heldWarnings.splice(0)) printWarning(message);
}

function configOf(flags: Record<string, unknown>): PublisherConfig {
	return loadConfig(flags.site as string | undefined);
}

// context: what the core needs to act on the target Site, and that Site's name.
// A command with an input loads the config before reading it, so a problem with
// the config comes first; the token is looked for only once the input is good.
async function context(flags: Record<string, unknown>, config = configOf(flags)): Promise<Context & { site: string }> {
	const { token } = await foundToken(config.site);
	const repo = new GitHub({ ...config, token });
	const warn = flags.json ? (message: string) => void heldWarnings.push(message) : printWarning;
	return { site: config.site, repo, poll: config.poll, slugs: slugSource(config.forcedSlugs), warn, getFault: config.getFault };
}

async function main(argv: string[]): Promise<number> {
	try {
		refuseToken(argv);
		const twoWords = argv.slice(0, 2).join(' ');
		const [name, rest] = Object.hasOwn(COMMANDS, twoWords) ? [twoWords, argv.slice(2)] : [argv[0], argv.slice(1)];
		if (name === undefined || name.startsWith('-')) throw new UsageError(usageLine());
		const cmd = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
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
		const { lines, json, code = EXIT.ok } = await cmd.run(args, parsed.values);
		for (const line of parsed.values.json ? [JSON.stringify(json)] : lines) process.stdout.write(`${line}\n`);
		return code;
	} catch (e) {
		releaseWarnings();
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

// An interrupted get removes what it already wrote (output.ts); an interrupted
// change still gives its warnings.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
	process.on(signal, () => {
		undoAll();
		releaseWarnings();
		process.exit(code);
	});
}

process.exitCode = await main(process.argv.slice(2));
