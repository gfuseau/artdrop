#!/usr/bin/env node
// artdrop: the Publisher's command line.
//   artdrop publish <file|dir|-> [name]   (-: the page on stdin)
//   artdrop update <slug> <file|dir>
//   artdrop get <slug> <dir>
//   artdrop delete <slug>
//   artdrop list [words...] [--all]
//   artdrop status
//   artdrop new-site <dir> <address>
//   artdrop setup
//   artdrop skill install
// `artdrop`, `artdrop --help` and `artdrop <command> --help` print the help (help.ts).
// Each but new-site and skill install takes --site <name>: the Site it targets (config.ts, targetSite), or
// for setup the one it saves. None takes a token (refuseToken).
// Parses arguments, reads the input files, calls the Publisher core and prints
// the result. The contract agents rely on: after publish or update the Link is
// the last stdout line; warnings and failures go to stderr, prefixed `artdrop:`;
// the exit code says how it ended (EXIT below).
//
// With --json (every command but new-site, setup and skill install), stdout is one JSON object instead, its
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
import { commandHelp, type Described, HELP_OPTION, mainHelp, type Option, usageOf } from './help.ts';
import { readInput, readStdin } from './input-files.ts';
import { newSite } from './new-site.ts';
import { setup, type SetupFlags } from './setup.ts';
import { checkSkill, installSkill, linkForClaudeCode, skillJson, skillLine, skillNotice, type SkillReport } from './skill.ts';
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

// Its description is what the help and the usage lines are made of.
interface Command extends Described {
	minArgs: number;
	maxArgs: number;
	run(args: string[], flags: Record<string, unknown>): Promise<Result>;
}

// What a command that ran to its end gives; one that failed throws instead.
interface Result {
	// The lines for stdout. After publish or update the last is the live Link;
	// after get, new-site and skill install, a path.
	lines: string[];
	// The object for stdout instead of the lines, under --json.
	json?: object;
	// The exit code: EXIT.ok by default.
	code?: number;
}

// The options of every command that targets a Site and gives a `json` result.
const OPTIONS = {
	site: { type: 'string', value: 'name', about: 'the Site to use, instead of the default one' },
	json: { type: 'boolean', about: 'print one JSON object instead of text' },
} satisfies Record<string, Option>;

// By name; a name of two words is a command and its subcommand.
const COMMANDS: Record<string, Command> = {
	publish: {
		args: '<file|dir|-> [name]',
		group: 'Artifacts',
		about: 'put a page online and print its Link',
		details: [
			'<file|dir|->  an HTML file, a folder with an index.html, or - for stdin',
			'[name]        a readable Link, which others can guess (default: random)',
			'',
			'It waits until the page is live, usually about a minute.',
		],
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
		args: '<slug> <file|dir>',
		group: 'Artifacts',
		about: 'replace an Artifact, keeping its Link',
		details: [
			"<slug>      the last part of the Artifact's Link",
			'<file|dir>  an HTML file, or a folder with an index.html',
			'',
			'The new files replace all the old ones. It waits until the change is live,',
			'usually about a minute.',
		],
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
		args: '<slug> <dir>',
		group: 'Artifacts',
		about: "copy an Artifact's files to this machine",
		details: [
			"<slug>  the last part of the Artifact's Link",
			'<dir>   the folder to put them in: a new or an empty one',
		],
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
		args: '<slug>',
		group: 'Artifacts',
		about: 'take an Artifact down: its Link stops working',
		details: [
			"<slug>  the last part of the Artifact's Link",
			'',
			'It asks for no confirmation, and waits until the Link is gone.',
		],
		minArgs: 1,
		maxArgs: 1,
		options: OPTIONS,
		async run([slug], flags) {
			const { site, ...ctx } = await context(flags);
			const { link } = await remove(ctx, slug!);
			return { lines: [`deleted ${slug}: ${link} no longer works`], json: { site, slug, link } };
		},
	},
	list: {
		args: '[words...]',
		group: 'Artifacts',
		about: 'list Artifacts and their Links, newest first',
		details: [
			'[words...]  only those whose slug or title has all these words',
		],
		minArgs: 0,
		maxArgs: Infinity,
		options: { all: { type: 'boolean', about: 'every match, not only the newest ones' }, ...OPTIONS },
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
		args: '',
		group: 'This machine',
		about: 'check your Sites, tokens and agent skill',
		details: [
			'It publishes nothing.',
		],
		minArgs: 0,
		maxArgs: 0,
		options: { ...OPTIONS, site: { ...OPTIONS.site, about: 'check only this Site, instead of every one' } },
		async run(_args, flags) {
			const reports: SiteReport[] = [];
			for (const site of targetSites(flags.site as string | undefined)) reports.push(await reportOn(site));
			return resultOf(reports, flags.json === true, await checkSkill());
		},
	},
	'new-site': {
		args: '<dir> <address>',
		group: 'This machine',
		about: 'write the files of a new Site, to put on GitHub',
		details: [
			'<dir>      the folder to put them in: a new or an empty one',
			"<address>  the Site's address: <name>.<your-subdomain>.workers.dev, which is",
			'           free, or a domain you have on Cloudflare',
			'',
			'It puts nothing online. The next steps are in the setup guide:',
			'https://github.com/gfuseau/artdrop/blob/main/docs/setup.md',
		],
		minArgs: 2,
		maxArgs: 2,
		options: {},
		async run([dir, address]) {
			return { lines: [await newSite(dir!, address!)] };
		},
	},
	setup: {
		args: '',
		group: 'This machine',
		about: 'add or change a Site and its GitHub token',
		details: [
			'In a terminal it asks for whatever the options leave out.',
		],
		minArgs: 0,
		maxArgs: 0,
		options: {
			site: { type: 'string', value: 'name', about: 'the name of the Site to add or change' },
			repo: { type: 'string', value: 'owner/repo', about: 'its GitHub repository' },
			branch: { type: 'string', value: 'branch', about: 'the branch it deploys from' },
			default: { type: 'boolean', about: 'make it the default Site' },
			'token-stdin': { type: 'boolean', about: 'read the token from stdin' },
			'shared-token': { type: 'boolean', about: 'use one token for every Site' },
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
		args: '',
		group: 'This machine',
		about: 'install or update the skill your agents use',
		details: [
			'It copies the skill to ~/.agents/skills/artdrop. When ~/.claude exists, it',
			'also links ~/.claude/skills/artdrop to that copy, for Claude Code.',
		],
		minArgs: 0,
		maxArgs: 0,
		options: {
			target: { type: 'string', value: 'dir', about: "the skill's own folder, instead of ~/.agents/skills/artdrop" },
			force: { type: 'boolean', about: 'overwrite files of the same name in a folder of something else' },
		},
		async run(_args, flags) {
			const target = flags.target as string | undefined;
			// An unset shell variable, most likely: it would mean the current folder.
			if (target === '') throw new UsageError('--target: a folder has a name');
			const dir = await installSkill(target, flags.force === true);
			if (target !== undefined) return { lines: [dir] };
			const { link, problem } = await linkForClaudeCode(dir);
			if (problem) printWarning(problem);
			return { lines: [...(link ? [`linked for Claude Code: ${link}`] : []), dir] };
		},
	},
};

const SEE_HELP = "see 'artdrop --help'";

function usageLine(name: string): string {
	return `usage: artdrop ${usageOf(name, COMMANDS[name]!)}`;
}

// commandNamed: the command these arguments start with, and the rest of them.
// The first word of a two-word command is enough to be shown its usage or help.
function commandNamed(argv: string[]): { name: string; rest: string[] } {
	const [first, second, ...rest] = argv;
	const twoWords = `${first} ${second}`;
	if (Object.hasOwn(COMMANDS, twoWords)) return { name: twoWords, rest };
	if (first!.startsWith('-')) throw new UsageError(`unknown option: ${first}\n${SEE_HELP}`);
	if (Object.hasOwn(COMMANDS, first!)) return { name: first!, rest: argv.slice(1) };
	const whole = Object.keys(COMMANDS).find((name) => name.startsWith(`${first} `));
	if (whole === undefined) throw new UsageError(`unknown command: ${first}\n${SEE_HELP}`);
	if (isHelp(second)) return { name: whole, rest: argv.slice(1) };
	throw new UsageError(usageLine(whole));
}

function isHelp(arg?: string): boolean {
	return arg === '--help' || arg === '-h';
}

// help: `artdrop help [command]`. It only ever prints: any option is ignored.
function help(args: string[]): number {
	const words = args.filter((arg) => !arg.startsWith('-'));
	if (words.length === 0) return print(mainHelp(COMMANDS));
	const { name } = commandNamed([...words, '--help']);
	return print(commandHelp(name, COMMANDS[name]!));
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
// check, which are public and whether the agent skill, when it was checked, is
// out of date (the last two are warnings of the object under --json). The skill
// never changes the exit code: publishing works without it.
function resultOf(reports: SiteReport[], inJson: boolean, skill?: SkillReport): Result {
	const notices = [...reports.map(publicNotice), skill && skillNotice(skill)].filter((notice) => notice !== undefined);
	if (!inJson) for (const notice of notices) printErr(notice);
	for (const { site, ok } of reports) if (!ok) printErr(`a check failed for the Site '${site}'`);
	const ok = reports.every((r) => r.ok);
	return {
		lines: [...reports.map(reportLines), ...(skill ? [[skillLine(skill)]] : [])].flatMap((part, i) => (i === 0 ? part : ['', ...part])),
		json: { ok, sites: reports.map(reportJson), ...(skill && { skill: skillJson(skill) }), warnings: notices },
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
		if (argv[0] === 'help') return help(argv.slice(1));
		if (argv.length === 0 || isHelp(argv[0])) return print(mainHelp(COMMANDS));
		const { name, rest } = commandNamed(argv);
		const cmd = COMMANDS[name]!;
		const options: ParseArgsOptionsConfig = { ...cmd.options, ...HELP_OPTION };
		let parsed;
		try {
			parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options });
		} catch (e) {
			// parseArgs rejects unknown options with a TypeError carrying this code.
			if ((e as NodeJS.ErrnoException).code?.startsWith('ERR_PARSE_ARGS_')) throw new UsageError(`${(e as Error).message}\n${usageLine(name)}`);
			throw e;
		}
		if (parsed.values.help) return print(commandHelp(name, cmd));
		const args = parsed.positionals;
		if (args.length < cmd.minArgs || args.length > cmd.maxArgs) throw new UsageError(usageLine(name));
		const { lines, json, code = EXIT.ok } = await cmd.run(args, parsed.values);
		return print(parsed.values.json ? [JSON.stringify(json)] : lines, code);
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

// print: these lines on stdout; the exit code.
function print(lines: string[], code: number = EXIT.ok): number {
	for (const line of lines) process.stdout.write(`${line}\n`);
	return code;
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

// An interrupted get or new-site removes what it already wrote (output.ts); an interrupted
// change still gives its warnings.
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
	process.on(signal, () => {
		undoAll();
		releaseWarnings();
		process.exit(code);
	});
}

process.exitCode = await main(process.argv.slice(2));
