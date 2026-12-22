// The help of `artdrop --help` and `artdrop <command> --help`, and the usage
// lines of wrong arguments, all made from what cli.ts says of each command.
// Lines stay within 80 columns.

import type { ParseArgsOptionsConfig } from 'node:util';

export interface Option {
	type: 'string' | 'boolean';
	short?: string;
	// What a string option takes, as shown in the usage line.
	value?: string;
	about: string;
}

export interface Described {
	// Positional arguments, as shown in the usage line.
	args: string;
	// The heading it is listed under.
	group: string;
	// What it does, in a few words.
	about: string;
	// More lines for its own help: its arguments, and what to know before running it.
	details?: string[];
	options: Record<string, Option>;
}

export const HELP_OPTION = { help: { type: 'boolean', short: 'h', about: 'show this help' } } satisfies ParseArgsOptionsConfig & Record<string, Option>;

// usageOf: a command with everything it takes, on one line.
export function usageOf(name: string, { args, options }: Described): string {
	return [withArgs(name, args), ...Object.entries(options).map(([key, option]) => `[${flag(key, option)}]`)].join(' ');
}

// mainHelp: what artdrop is, and its commands by group.
export function mainHelp(commands: Record<string, Described>): string[] {
	const all = Object.entries(commands);
	const width = Math.max(...all.map(([name, { args }]) => withArgs(name, args).length));
	const groups = [...new Set(all.map(([, { group }]) => group))];
	return [
		'artdrop publishes HTML pages (Artifacts) to your own Site, each at its own Link.',
		'',
		'Usage: artdrop <command> [options]',
		...groups.flatMap((title) => [
			'',
			`${title}:`,
			...all.filter(([, { group }]) => group === title).map(([name, { args, about }]) => row(withArgs(name, args), about, width)),
		]),
		'',
		'<slug> is the last part of a Link: poster in https://example.com/poster/',
		'',
		'Examples:',
		'  artdrop publish page.html           at a random Link',
		'  artdrop publish ./my-folder poster  at a Link that ends in /poster/',
		'',
		"Run 'artdrop <command> --help' for a command's options.",
	];
}

// commandHelp: one command, its arguments and its options.
export function commandHelp(name: string, command: Described): string[] {
	const options = Object.entries({ ...command.options, ...HELP_OPTION });
	const width = Math.max(...options.map(([key, option]) => flag(key, option).length));
	return [
		`artdrop ${name}: ${command.about}`,
		'',
		`Usage: artdrop ${withArgs(name, command.args)} [options]`,
		...(command.details ? ['', ...command.details.map((line) => line && `  ${line}`)] : []),
		'',
		'Options:',
		...options.map(([key, option]) => row(flag(key, option), option.about, width)),
	];
}

function withArgs(name: string, args: string): string {
	return args === '' ? name : `${name} ${args}`;
}

function flag(name: string, { short, value }: Option): string {
	return `${short ? `-${short}, ` : ''}--${name}${value ? ` <${value}>` : ''}`;
}

function row(left: string, right: string, width: number): string {
	return `  ${left.padEnd(width)}  ${right}`;
}
