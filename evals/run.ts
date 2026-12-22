// `pnpm run eval`: gives an agent the requests in cases.ts and reports which it
// got right. Each is a paid model run, so it is started by hand, never by CI.

import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { cases } from './cases.ts';
import { harnesses } from './harnesses.ts';
import { runCase } from './run-case.ts';

const root = resolve(import.meta.dirname, '..');
const USAGE = `usage: pnpm run eval [options]
  --harness <name>   ${Object.keys(harnesses).join(', ')} (default: claude)
  --model <id>       any model the harness knows (default: the harness's, in evals/harnesses.ts)
  --effort <level>   any effort the harness knows (default: the harness's own)
  --skill <folder>   the skill to test (default: skill/)
  --case <names>     some cases, comma-separated: ${Object.keys(cases).join(', ')}`;

function stop(message: string): never {
	console.error(message);
	process.exit(2);
}

function options() {
	try {
		return parseArgs({
			options: {
				harness: { type: 'string', default: 'claude' },
				model: { type: 'string' },
				effort: { type: 'string' },
				skill: { type: 'string', default: join(root, 'skill') },
				case: { type: 'string', default: Object.keys(cases).join() },
				help: { type: 'boolean', short: 'h' },
			},
		}).values;
	} catch (e) {
		return stop(`${(e as Error).message}\n${USAGE}`);
	}
}

const opts = options();
if (opts.help) {
	console.log(USAGE);
	process.exit();
}
const harness = Object.hasOwn(harnesses, opts.harness) ? harnesses[opts.harness]! : stop(`no harness '${opts.harness}'\n${USAGE}`);
const names = [...new Set(opts.case.split(','))];
for (const name of names) if (!Object.hasOwn(cases, name)) stop(`no case '${name}'\n${USAGE}`);
// Where the user is: pnpm runs scripts from the checkout's root.
const skill = resolve(process.env.INIT_CWD ?? '.', opts.skill);
if (!statSync(join(skill, 'SKILL.md'), { throwIfNoEntry: false })) stop(`no SKILL.md in ${skill}`);

const model = opts.model ?? harness.defaultModel;
const results = join(root, 'evals', 'results', new Date().toISOString().replace(/\W/g, '-'));
mkdirSync(results, { recursive: true });
console.log(`${opts.harness}, ${model}${opts.effort ? `, ${opts.effort} effort` : ''}, skill in ${relative(root, skill) || '.'}\n`);

// Stopping the eval ends the agents, and each case cleans up after itself.
const stopped = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => stopped.abort());

const width = Math.max(...names.map((n) => n.length));
const verdicts = Object.fromEntries(
	await Promise.all(
		names.map(async (name) => {
			const v = await runCase(cases[name]!, harness, { skill, model, effort: opts.effort, transcript: join(results, `${name}.jsonl`), stop: stopped.signal });
			console.log(`${{ pass: '✔', fail: '✘', error: '!' }[v.result]} ${name.padEnd(width)}  ${v.result}  ${v.seconds} s${v.why.map((w) => `\n    ${w}`).join('')}`);
			return [name, v] as const;
		}),
	),
);
writeFileSync(join(results, 'results.json'), `${JSON.stringify({ harness: opts.harness, model, effort: opts.effort, skill, verdicts }, null, '\t')}\n`);

const all = Object.values(verdicts);
const passed = all.filter((v) => v.result === 'pass').length;
const cost = all.reduce((sum, v) => sum + (v.costUsd ?? 0), 0);
console.log(`\n${passed} of ${all.length} passed${cost ? `, $${cost.toFixed(2)} as the harness counts it` : ''}\nwhat the agents did and said: ${relative(process.env.INIT_CWD ?? '.', results)}/`);
process.exitCode = passed === all.length ? 0 : 1;
