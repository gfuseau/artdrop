// The npm package as a user gets it: packed, installed under a temporary prefix
// and run from inside node_modules, against the fake GitHub. `pnpm run smoke`
// runs it, after `pnpm run build`; `pnpm test` doesn't, so it needs no build.
// Everything runs on the Node that runs this file. npm fetches the package's
// dependencies, so unlike the other tests this one needs the network.

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { configFolder, ENV } from '../src/config.ts';
import { linkFor, publishedSlug, runProcess, type World, world } from './helpers.ts';

const ROOT = join(import.meta.dirname, '..');
const SKILL_FILES = ['SKILL.md', 'authoring.md', 'media.md'];
const KIT_FILES = [
	'.github/workflows/site.yml', 'README.md', 'cloudflare.config.ts', 'package-lock.json', 'package.json',
	'site.config.json', 'site/404.html', 'site/_headers', 'site/index.html', 'site/robots.txt',
];

const scratch = mkdtempSync(join(tmpdir(), 'artdrop-smoke-'));
const prefix = join(scratch, 'prefix');
const installed = join(prefix, 'lib', 'node_modules', 'artdrop');
const artdrop = join(prefix, 'bin', 'artdrop');
// A PATH with this Node, for the binary's shebang, and no `gh`.
const nodeOnly = join(scratch, 'node-only');

before(() => {
	console.log(`the package on Node ${process.version}`);
	mkdirSync(nodeOnly);
	symlinkSync(process.execPath, join(nodeOnly, 'node'));
	execFileSync('pnpm', ['pack', '--pack-destination', scratch], { cwd: ROOT });
	const [tarball, ...others] = readdirSync(scratch).filter((f) => f.endsWith('.tgz'));
	assert.ok(tarball && others.length === 0);
	execFileSync('npm', ['install', '--global', '--prefix', prefix, '--no-audit', '--no-fund', join(scratch, tarball)], { cwd: scratch });
});
after(() => rmSync(scratch, { recursive: true, force: true }));

// installedWorld: a world whose `run` is the installed binary, started by its
// name's file as a shell would.
async function installedWorld(t: TestContext): Promise<World> {
	const w = await world(t);
	// The compile cache is by path, and this one is gone after the run: it goes too.
	const env = { ...w.env, PATH: nodeOnly, NODE_COMPILE_CACHE: join(scratch, 'compile-cache') };
	return { ...w, env, run: (args, opts = {}) => runProcess(artdrop, args, opts.cwd ?? w.cwd, { ...env, ...opts.env }, opts.stdin) };
}

// freshMachine: no Site, no token, and the real keyring code with no Secret
// Service to reach, as on a headless server; never this machine's own keyring.
function freshMachine(w: World): Record<string, string> {
	return {
		XDG_CONFIG_HOME: join(w.dir, 'fresh'),
		[ENV.token]: '',
		[ENV.testKeyring]: '',
		DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(w.dir, 'no-bus')}`,
	};
}

test('package: it holds the one compiled file, the setup guide, the skill and the Starter kit, beside what npm always adds', () => {
	const files = readdirSync(installed, { recursive: true, encoding: 'utf8' }).filter((f) => !f.startsWith('node_modules') && statSync(join(installed, f)).isFile());
	assert.deepEqual(files.sort(), ['LICENSE', 'README.md', 'dist/cli.js', 'docs/setup.md', 'package.json', ...SKILL_FILES.map((f) => `skill/${f}`), ...KIT_FILES.map((f) => `site-kit/${f}`)].sort());
});

test('package: publish makes an Artifact live, list finds it and status passes every check', async (t) => {
	const w = await installedWorld(t);
	const published = await w.run(['publish', w.makeFolder()]);
	assert.equal(published.code, 0, published.stderr);
	const slug = publishedSlug(w.fake);
	assert.ok(slug);
	assert.equal(published.lastLine, linkFor(slug));

	const list = await w.run(['list', 'folder']);
	assert.equal(list.code, 0, list.stderr);
	assert.match(list.stdout, new RegExp(`^${slug} · Folder page · \\d{4}-\\d\\d-\\d\\d · ${linkFor(slug)}\\n$`));

	const status = await w.run(['status']);
	assert.equal(status.code, 0, status.stdout + status.stderr);
	assert.match(status.stdout, /ok    write a blob/);
});

test('package: skill install copies the skill the package holds', async (t) => {
	const w = await installedWorld(t);
	const r = await w.run(['skill', 'install']);
	assert.equal(r.code, 0, r.stderr);
	const folder = join(w.home, '.agents', 'skills', 'artdrop');
	assert.equal(r.lastLine, folder);
	assert.deepEqual(readdirSync(folder).sort(), SKILL_FILES);
	for (const f of SKILL_FILES) assert.equal(readFileSync(join(folder, f), 'utf8'), readFileSync(join(ROOT, 'skill', f), 'utf8'));
});

// The kit's own workflow steps up to the deploy, with --dry-run: what Cloudflare's
// CLI makes of the kit, for both kinds of address. It needs no account. That CLI
// runs in the Site's workflow, never on the Node that runs artdrop, and installing
// it is most of this file's time: the oldest Node only writes the Sites.
const onOldestNode = process.versions.node.startsWith('22.');

test("package: what new-site writes, for a workers.dev address or a domain, is a Site Cloudflare's CLI can deploy there", async (t) => {
	const w = await installedWorld(t);
	const sites = [
		{ address: 'pages.your-name.workers.dev', worker: { name: 'pages', workersDev: true, domains: undefined } },
		{ address: 'pages.example.com', worker: { name: 'pages-example-com', workersDev: false, domains: ['pages.example.com'] } },
	];
	let cf: string | undefined; // the first Site's installed CLI, which the next one takes
	for (const { address, worker } of sites) {
		const r = await w.run(['new-site', address, address]);
		assert.equal(r.code, 0, r.stderr);
		const written = readdirSync(r.lastLine, { recursive: true, encoding: 'utf8' }).filter((f) => statSync(join(r.lastLine, f)).isFile());
		assert.deepEqual(written.sort(), KIT_FILES.toSorted());
		if (onOldestNode) continue;
		const npm = (...args: string[]) => execFileSync('npm', args, { cwd: r.lastLine, env: { PATH: process.env.PATH, HOME: w.home, CI: 'true' }, encoding: 'utf8' });
		const modules = join(r.lastLine, 'node_modules');
		if (cf) renameSync(cf, modules);
		else npm('ci', '--ignore-scripts', '--no-audit', '--no-fund');
		cf = modules;
		npm('exec', '--no', '--', 'cf', 'deploy', 'site', '--dry-run');
		const out = join(r.lastLine, '.cloudflare', 'output', 'v1', 'workers', 'default');
		const { name, workersDev, domains } = JSON.parse(readFileSync(join(out, 'worker.config.json'), 'utf8'));
		assert.deepEqual({ name, workersDev, domains }, worker);
		assert.deepEqual(readdirSync(join(out, 'assets')).sort(), ['404.html', '_headers', 'index.html', 'robots.txt']);
	}
});

// ctrlCAt: runs the installed binary in a pseudo-terminal (that of `script`) and
// presses Ctrl-C once `question` is on screen.
function ctrlCAt(w: World, question: string, args: string[], env: Record<string, string>): Promise<{ code: number | null; screen: string }> {
	return new Promise((resolve, reject) => {
		// script's terminal says it is 0 columns wide, as some others do: setup must
		// still ask its questions on whole lines.
		const command = [artdrop, ...args].join(' ');
		const child = spawn('/usr/bin/script', ['--quiet', '--return', '--command', command, '/dev/null'], { cwd: w.cwd, env: { ...w.env, ...env, PATH: `${nodeOnly}:/usr/bin:/bin`, SHELL: '/bin/sh', TERM: 'xterm' }, timeout: 20_000 });
		let screen = '';
		let pressed = false;
		child.stdout.setEncoding('utf8').on('data', (d) => {
			screen += d;
			if (pressed || !screen.includes(question)) return;
			pressed = true;
			child.stdin.write('\x03');
		});
		child.on('error', reject);
		child.on('close', (code) => resolve({ code, screen }));
	});
}

// Elsewhere than on Linux, the two tests below would reach this machine's own
// keyring, or need another `script`.
const linuxOnly = { skip: process.platform !== 'linux' && 'Linux only' };

test('package: the OS keyring library loads, and without a keyring setup keeps the token in a file only the user can read, which publish then uses', linuxOnly, async (t) => {
	const w = await installedWorld(t);
	const env = freshMachine(w);
	// setup falls back to a file as well when the library is missing, so load it by itself.
	const load = await runProcess(process.execPath, ['--input-type=module', '--eval', "console.log(typeof (await import('@napi-rs/keyring')).AsyncEntry)"], installed, w.env);
	assert.equal(load.stdout, 'function\n', load.stderr);

	const setup = await w.run(['setup', '--site', 'blog', '--repo', 'your-name/your-site', '--token-stdin'], { env, stdin: `${w.fake.token}\n` });
	assert.equal(setup.code, 0, setup.stdout + setup.stderr);
	const file = join(configFolder({ ...w.env, ...env }), 'credentials', 'site-blog.token');
	assert.ok(setup.stdout.includes(`token from the file ${file}`), setup.stdout);
	assert.equal(statSync(file).mode & 0o777, 0o600);

	const published = await w.run(['publish', w.makeHtml()], { env });
	assert.equal(published.code, 0, published.stderr);
	assert.equal(published.lastLine, linkFor(publishedSlug(w.fake)!));
});

test('package: setup in a terminal asks its questions, and Ctrl-C leaves with nothing saved', linuxOnly, async (t) => {
	const w = await installedWorld(t);
	const r = await ctrlCAt(w, "The Site's name", ['setup'], freshMachine(w));
	assert.match(r.screen, /artdrop: setup cancelled: nothing saved/);
	assert.equal(r.code, 1);
	assert.ok(!existsSync(join(w.dir, 'fresh', 'artdrop', 'config.json')));
	assert.deepEqual(w.fake.requests, []);
});
