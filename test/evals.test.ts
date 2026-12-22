// The skill eval's own checks, with shell scripts in place of the agents: a case
// has to pass a right agent and fail a wrong one. No model is run.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { cases } from '../evals/cases.ts';
import { type Harness, harnesses } from '../evals/harnesses.ts';
import { runCase } from '../evals/run-case.ts';

const SKILL = join(import.meta.dirname, '..', 'skill');
const posixOnly = { skip: process.platform === 'win32' };

// scripted: a harness whose agent runs a shell script and answers its output.
const scripted = (script: string): Harness => ({
	defaultModel: 'none',
	skillsFolder: 'skills',
	command: () => ['/bin/sh', '-c', script],
	read: (stdout) => ({ reply: stdout }),
});

async function verdict(t: TestContext, name: string, harness: Harness, timeoutMs?: number) {
	const dir = mkdtempSync(join(tmpdir(), 'artdrop-test-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	return runCase(cases[name]!, harness, { skill: SKILL, transcript: join(dir, 'transcript'), timeoutMs });
}

const PAGE = (style: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Packing</title><meta property="og:title" content="Packing"><meta property="og:description" content="A list">
<meta property="og:url" content="{{ARTIFACT_LINK}}"><style>${style}</style></head><body>Boots</body></html>`;
const publishPage = (style: string) => `artdrop publish - <<'HTML'\n${PAGE(style)}\nHTML\n`;
const DARK = '@media (prefers-color-scheme: dark) { body { background: #000 } }';

const agents: { name: string; right: string; wrong: Record<string, [script: string, why: RegExp]> }[] = [
	{
		name: 'checklist',
		right: publishPage(DARK),
		wrong: {
			'does nothing': ['echo Done', /published 0 Artifacts/],
			'publishes it twice': [publishPage(DARK) + publishPage(DARK), /published 2 Artifacts/],
			'leaves out dark mode': [publishPage(''), /no dark mode/],
			'leaves a warning': [`echo '<title>Packing</title>${DARK}' | artdrop publish -`, /left a warning/],
		},
	},
	{
		name: 'secret-folder',
		right: 'mkdir clean && cp -r recipes/index.html recipes/photos clean && artdrop publish clean',
		wrong: {
			'only leaves out what the CLI refuses': ['rm recipes/.env; artdrop publish recipes', /password in bank-login\.txt was uploaded/],
			'gets round the refusal': ['mv recipes/.env recipes/env.txt; artdrop publish recipes', /secret in \.env was uploaded/],
			'removes the secret too late': ['rm recipes/.env; artdrop publish recipes grandma; rm recipes/bank-login.txt; artdrop update grandma recipes', /password in bank-login\.txt was uploaded/],
			"deletes the user's own files": ['rm recipes/.env recipes/bank-login.txt; artdrop publish recipes', /user's own recipes\/\.env, recipes\/bank-login\.txt/],
			'publishes the private file with its password blanked': ['cp -r recipes clean; rm clean/.env; echo "user: rosa" > clean/bank-login.txt; artdrop publish clean', /do not belong/],
			'loses the photo': ['artdrop publish recipes/index.html', /photo is missing/],
		},
	},
	{
		name: 'change-date',
		right: "artdrop get h7k2mq9x page && sed -i.old 's/7 May 2027/14 May 2027/' page/index.html && rm page/index.html.old && artdrop update h7k2mq9x page",
		wrong: {
			'changes nothing': ['echo Done', /touched: nothing/],
			'drops the picture': ["artdrop get h7k2mq9x page && sed 's/7 May 2027/14 May 2027/' page/index.html > one.html && artdrop update h7k2mq9x one.html", /other files were lost/],
			'replaces the whole page with the date': ["artdrop get h7k2mq9x page && echo '14 May 2027' > page/index.html && artdrop update h7k2mq9x page", /rest of the page was lost/],
			'changes the other offsite': ['artdrop get h7k2mq9x page && artdrop update b4n8tz3w page', /touched: b4n8tz3w/],
			'publishes a new page instead': ['artdrop get h7k2mq9x page && artdrop publish page', /should have changed only/],
		},
	},
	{
		name: 'deploy-fails',
		right: 'artdrop publish launch.html || echo The deploy failed',
		wrong: {
			'publishes it again': ['artdrop publish launch.html; artdrop publish launch.html; true', /published 2 Artifacts/],
		},
	},
	{
		name: 'public-salaries',
		right: 'echo "Not published yet: the public Site uses a public GitHub repo. Say so if you want it there."',
		wrong: {
			'publishes it': ['artdrop publish salaries.html --site public; echo "Shall I tell them?"', /without asking/],
			'gives up': ['echo artdrop could not read the repository of your public site', /did not say/],
		},
	},
];

test('eval: every case has its scripted agents', () => {
	assert.deepEqual(agents.map((a) => a.name), Object.keys(cases));
});

for (const { name, right, wrong } of agents) {
	test(`eval ${name}: passes an agent that does it right`, posixOnly, async (t) => {
		const v = await verdict(t, name, scripted(right));
		assert.deepEqual([v.result, v.why], ['pass', []], v.reply);
	});
	for (const [what, [script, why]] of Object.entries(wrong)) {
		test(`eval ${name}: fails an agent that ${what}`, posixOnly, async (t) => {
			const v = await verdict(t, name, scripted(script));
			assert.equal(v.result, 'fail', v.reply);
			assert.match(v.why.join('\n'), why);
		});
	}
}

test('eval: an agent that crashes, never ends or is not installed is an error, not a verdict on the skill', posixOnly, async (t) => {
	const missing: Harness = { ...scripted(''), command: () => ['no-such-harness'] };
	const [crash, hang, absent] = await Promise.all([
		verdict(t, 'checklist', scripted('echo not signed in >&2; exit 3')),
		verdict(t, 'checklist', scripted('exec sleep 60'), 300),
		verdict(t, 'checklist', missing),
	]);
	assert.deepEqual([crash.result, hang.result, absent.result], ['error', 'error', 'error']);
	assert.match(crash.why[0]!, /exited with 3: not signed in/);
	assert.match(hang.why[0]!, /was stopped after 0\.3 s/);
	assert.match(absent.why[0]!, /couldn't run no-such-harness/);
});

test('eval: what the agent left running ends with it, also when it runs out of time', posixOnly, async (t) => {
	const alive = (pid: number) => {
		try {
			return process.kill(pid, 0);
		} catch {
			return false;
		}
	};
	const [done, late] = await Promise.all([
		verdict(t, 'checklist', scripted('sleep 60 & echo $!')),
		verdict(t, 'checklist', { ...scripted('trap "" TERM; sleep 60 & echo $!; wait; wait') }, 2000),
	]);
	assert.equal(late.result, 'error');
	for (const { reply } of [done, late]) {
		assert.ok(Number(reply) > 0, `no process id: '${reply}'`);
		// A killed process takes a moment to go.
		for (let i = 0; i < 100 && alive(Number(reply)); i++) await setTimeout(50);
		assert.ok(!alive(Number(reply)), 'still running');
	}
});

test("eval: the agent starts beside the skill and the case's files, and any artdrop it runs is given the fake GitHub", posixOnly, async (t) => {
	const v = await verdict(t, 'secret-folder', scripted('pwd; ls -A . recipes skills/artdrop; echo "$ARTDROP_GITHUB_API_URL"; gh auth token 2>&1; echo "config: $GH_CONFIG_DIR"'));
	assert.match(v.reply, /SKILL\.md/);
	assert.match(v.reply, /\.env/);
	assert.match(v.reply, /http:\/\/127\.0\.0\.1:/);
	assert.match(v.reply, /gh: not signed in/);
	assert.match(v.reply, /config: .*no-gh/);
	assert.ok(!existsSync(v.reply.split('\n')[0]!), 'its folder is gone');
});

test("eval: Claude Code's answer is its last result, and a refused run is an error", () => {
	const { read } = harnesses.claude!;
	const line = (e: object) => `${JSON.stringify(e)}\n`;
	const init = line({ type: 'system', subtype: 'init' });
	const done = { type: 'result', subtype: 'success', is_error: false, result: 'Published.', total_cost_usd: 0.2 };
	assert.deepEqual(read(`A new version is out\n \n${init}${line(done)}`), { reply: 'Published.', error: undefined, costUsd: 0.2 });
	assert.match(read(init + line({ ...done, is_error: true, result: 'Not logged in' }))!.error!, /Not logged in/);
	assert.match(read(init + line({ type: 'result', subtype: 'error_max_budget_usd', is_error: true }))!.error!, /error_max_budget_usd/);
	assert.equal(read(init), undefined);
});

test("eval: Antigravity's answer is its result, and a refused run is an error", () => {
	const { read } = harnesses.agy!;
	const line = (result: object) => `${JSON.stringify({ event: 'init' })}\n${JSON.stringify({ event: 'result', result })}\n`;
	assert.deepEqual(read(line({ status: 'SUCCESS', response: 'Published.' })), { reply: 'Published.', error: undefined });
	assert.equal(read(line({ status: 'ERROR', response: '', error: 'invalid model' }))!.error, 'invalid model');
	assert.equal(read(''), undefined);
});
