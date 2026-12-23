// The command line itself: usage errors and the output contract.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkFor, runCli, world } from './helpers.ts';

for (const args of [['publish'], ['publish', 'a.html', 'b', 'c'], ['publish', '--all']]) {
	test(`usage: '${['artdrop', ...args].join(' ')}' prints the usage on stderr, exits 2 and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const r = await w.run(args);
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.match(r.stderr, /^artdrop: .*usage: artdrop .*publish <file\|dir\|-> \[name\]/ms);
		assert.deepEqual(w.fake.requests, []);
	});
}

test('usage: an unknown command is named, points at the help and exits 2', async (t) => {
	const w = await world(t);
	const r = await w.run(['frobnicate']);
	assert.equal(r.code, 2);
	assert.equal(r.stdout, '');
	assert.equal(r.stderr, "artdrop: unknown command: frobnicate\nartdrop: see 'artdrop --help'\n");
	assert.deepEqual(w.fake.requests, []);
});

test('usage: an option before any command is named, points at the help and exits 2', async (t) => {
	const w = await world(t);
	const r = await w.run(['--all']);
	assert.equal(r.code, 2);
	assert.equal(r.stdout, '');
	assert.equal(r.stderr, "artdrop: unknown option: --all\nartdrop: see 'artdrop --help'\n");
});

const COMMAND_NAMES = ['publish', 'update', 'get', 'delete', 'list', 'status', 'new-site', 'setup', 'skill install'];

test('help: artdrop alone, --help, -h and help print the same help, a line per command, and exit 0 with no Site and no token', async (t) => {
	const w = await world(t);
	const env = { PATH: w.env.PATH!, HOME: w.cwd };
	const [first, ...others] = await Promise.all([[], ['--help'], ['-h'], ['help']].map((args) => runCli(args, w.cwd, env)));
	assert.equal(first!.code, 0);
	assert.equal(first!.stderr, '');
	for (const name of COMMAND_NAMES) assert.match(first!.stdout, new RegExp(`^  ${name}( [<[].*)?  +\\w.*$`, 'm'));
	for (const other of others) assert.deepEqual(other, first);
	assertFits(first!.stdout);
});

for (const name of COMMAND_NAMES) {
	test(`help: '${name} --help' says what it takes, whatever else is given, does nothing and exits 0`, async (t) => {
		const w = await world(t);
		const words = name.split(' ');
		const forms = [[...words, '--help'], [...words, w.makeHtml(), 'poster', '--help']];
		// The other forms are read before any command is: a command of each length is enough.
		if (name === 'publish' || name === 'skill install') forms.push([...words, '-h'], ['help', ...words]);
		const [first, ...others] = await Promise.all(forms.map((args) => w.run(args)));
		assert.equal(first!.code, 0, first!.stderr);
		assert.equal(first!.stderr, '');
		assert.ok(first!.stdout.startsWith(`artdrop ${name}: `), first!.stdout);
		assert.match(first!.stdout, new RegExp(`^Usage: artdrop ${name} `, 'm'));
		for (const other of others) assert.deepEqual(other, first);
		assertFits(first!.stdout);
		assert.deepEqual(w.fake.requests, []);
	});
}

test("help: it lists a command's own options, with what each one takes", async (t) => {
	const w = await world(t);
	const { stdout } = await w.run(['setup', '--help']);
	for (const option of ['--site <name>', '--repo <owner/repo>', '--branch <branch>', '--default', '--token-stdin', '--shared-token', '-h, --help']) {
		assert.match(stdout, new RegExp(`^  ${option}  +\\w`, 'm'));
	}
});

test("help: 'skill --help' is the help of skill install", async (t) => {
	const w = await world(t);
	const r = await w.run(['skill', '--help']);
	assert.equal(r.code, 0, r.stderr);
	assert.match(r.stdout, /^artdrop skill install: /);
});

test("help: a page named --help after '--' is an argument like any other", async (t) => {
	const w = await world(t);
	const r = await w.run(['publish', '--', '--help']);
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /not a file or folder: --help/);
});

test("help: 'help <command>' never runs the command, whatever follows it", async (t) => {
	const w = await world(t);
	for (const args of [['list', '--'], ['delete', '--'], ['status', '--site'], ['skill', '--']]) {
		const r = await w.run(['help', ...args]);
		assert.equal(r.code, 0, r.stderr);
		assert.ok(r.stdout.startsWith(`artdrop ${args[0]}`), r.stdout);
	}
	assert.deepEqual(w.fake.requests, []);
	const unknown = await w.run(['help', 'frobnicate']);
	assert.equal(unknown.code, 2);
	assert.match(unknown.stderr, /unknown command: frobnicate/);
});

test('help: status says that --site narrows it from every Site, not from the default one', async (t) => {
	const w = await world(t);
	const { stdout } = await w.run(['status', '--help']);
	assert.match(stdout, /--site <name>  check only this Site, instead of every one/);
});

// assertFits: no line is wider than a small terminal.
function assertFits(text: string): void {
	for (const line of text.split('\n')) assert.ok(line.length <= 80, `${line.length} columns: ${line}`);
}

// Names every JavaScript object answers to.
for (const name of ['constructor', 'toString', '__proto__']) {
	test(`usage: '${name}' is an unknown command like any other, and exits 2`, async (t) => {
		const w = await world(t);
		const r = await w.run([name]);
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.ok(r.stderr.startsWith(`artdrop: unknown command: ${name}\nartdrop: see 'artdrop --help'\n`), r.stderr);
		assert.deepEqual(w.fake.requests, []);
	});
}

// The names are written out, not read from ENV, so a changed name fails here.
for (const [name, value, message] of [
	['ARTDROP_POLL_SECS', 'soon', "must be a number >= 0, not 'soon'"],
	['ARTDROP_RUN_FIND_POLLS', '-1', "must be a number >= 0, not '-1'"],
	['ARTDROP_RUN_WAIT_POLLS', 'many', "must be a number >= 0, not 'many'"],
	['ARTDROP_TEST_GET_FAULT', 'explode', "must be fail:<n> or hang:<n>, not 'explode'"],
] as const) {
	test(`config: a malformed ${name} is named, exits 2 and asks GitHub nothing`, async (t) => {
		const w = await world(t);
		const r = await w.run(['publish', w.makeHtml()], { env: { [name]: value } });
		assert.equal(r.code, 2);
		assert.equal(r.stdout, '');
		assert.equal(r.stderr, `artdrop: ${name} ${message}\n`);
		assert.deepEqual(w.fake.requests, []);
	});
}

test('config: ARTDROP_GITHUB_TOKEN, ARTDROP_GITHUB_API_URL and ARTDROP_TEST_SLUGS decide the token, the GitHub asked and the random Link', async (t) => {
	const w = await world(t);
	const env = {
		PATH: w.env.PATH!,
		HOME: w.home,
		ARTDROP_GITHUB_TOKEN: w.fake.token,
		ARTDROP_GITHUB_API_URL: w.fake.url,
		ARTDROP_TEST_SLUGS: 'k3m9x2vp',
		ARTDROP_POLL_SECS: '0',
	};
	const r = await runCli(['publish', w.makeHtml()], w.cwd, env);
	assert.equal(r.code, 0, r.stderr);
	assert.equal(r.lastLine, linkFor('k3m9x2vp'));
});

test("unknown Artifact: the CLI points at 'artdrop list' and exits 1", async (t) => {
	const w = await world(t);
	const r = await w.run(['delete', 'nope']);
	assert.equal(r.code, 1);
	assert.equal(r.stdout, '');
	assert.match(r.stderr, /^artdrop: no Artifact 'nope': see 'artdrop list'$/m);
});

for (const command of [...COMMAND_NAMES, undefined]) {
	test(`token: ${command ?? 'artdrop'} refuses a token as an option, exits 2 and never repeats it`, async (t) => {
		const w = await world(t);
		const options = [['--token', 'secret-value']];
		// Every spelling, on the command with token options of its own.
		if (command === 'setup') options.push(['--token=secret-value'], ['--github-token=secret-value'], ['--token-stdin=secret-value'], ['--shared-token=secret-value']);
		for (const r of await Promise.all(options.map((option) => w.run([...(command ? command.split(' ') : []), ...option])))) {
			assert.equal(r.code, 2);
			assert.equal(r.stdout, '');
			assert.match(r.stderr, /^artdrop: a token is never taken as an option.*--token-stdin/);
			assert.doesNotMatch(r.stderr, /secret-value/);
		}
		assert.deepEqual(w.fake.requests, []);
	});
}
