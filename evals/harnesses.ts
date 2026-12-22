// The harnesses the eval can run an agent in: one entry each, picked with
// `--harness <name>`. A harness is a program that takes one request, works on it
// with a shell and a skill, and ends. Everything else in evals/ is the same for
// all of them.

export interface Ask {
	prompt: string;
	model: string;
	effort?: string; // the harness's own default if there is none
}

export interface Answer {
	reply: string; // the agent's last message to the user
	error?: string; // why the run doesn't count: the agent never got to finish
	costUsd?: number;
}

export interface Harness {
	defaultModel: string;
	// Where it looks for a project's skills, from the project's folder.
	skillsFolder: string;
	command(ask: Ask): [program: string, ...args: string[]];
	// Variables of this process the agent must not inherit.
	dropEnv?: RegExp;
	// What the agent answered, from all the harness printed on stdout; undefined
	// if it ended without an answer.
	read(stdout: string): Answer | undefined;
}

// lastEvent: the last one of a stream of JSON lines that `is` picks. Other
// lines, such as a notice of a new version, are skipped.
function lastEvent(stdout: string, is: (e: any) => boolean): any {
	return stdout.split('\n').filter((line) => line.startsWith('{')).map(parsed).findLast((e) => e && is(e));
}

function parsed(line: string): unknown {
	try {
		return JSON.parse(line);
	} catch {
		return undefined;
	}
}

// Claude Code, headless. It signs in as `claude` does on this machine; its own
// variables (ANTHROPIC_BASE_URL and the like) point it at another provider.
const claude: Harness = {
	defaultModel: 'claude-sonnet-5-6',
	skillsFolder: '.claude/skills',
	command: ({ prompt, model, effort }) => [
		'claude',
		'--print',
		prompt,
		'--model',
		model,
		...(effort ? ['--effort', effort] : []),
		// Only the skill under test: not the user's own settings, skills or MCP servers.
		'--setting-sources',
		'project',
		'--strict-mcp-config',
		'--allowedTools=Bash,Read,Write,Edit,Skill',
		'--no-session-persistence',
		// Stops a run that loops.
		'--max-budget-usd',
		'3',
		'--output-format',
		'stream-json',
		'--verbose',
	],
	// Set when the eval is itself started from a Claude Code session.
	dropEnv: /^(CLAUDECODE|CLAUDE_EFFORT|CLAUDE_PID|CLAUDE_CODE_(CHILD|SESSION|MESSAGING|TASK|ENTRYPOINT).*)$/,
	read(stdout) {
		const end = lastEvent(stdout, (e) => e.type === 'result');
		if (!end) return undefined;
		const reply: string = end.result ?? '';
		const error = end.is_error || end.subtype !== 'success' ? reply || end.subtype || 'unknown error' : undefined;
		return { reply, error, costUsd: end.total_cost_usd };
	},
};

// Antigravity's CLI, headless, with Google's models. It signs in as `agy` does on
// this machine. It has no way to leave out the user's own rules and skills; of
// two skills with one name it takes the project's, the one under test.
const agy: Harness = {
	defaultModel: 'gemini-4-neon',
	skillsFolder: '.agents/skills',
	command: ({ prompt, model, effort }) => [
		'agy',
		'--print',
		prompt,
		'--model',
		model,
		...(effort ? ['--effort', effort] : []),
		// A shared server would have the environment of whoever started it.
		'--no-server',
		'--dangerously-skip-permissions',
		'--output-format',
		'stream-json',
	],
	read(stdout) {
		const end = lastEvent(stdout, (e) => e.event === 'result')?.result;
		if (!end) return undefined;
		return { reply: end.response ?? '', error: end.status === 'SUCCESS' ? undefined : end.error || end.status || 'unknown error' };
	},
};

export const harnesses: Record<string, Harness> = { claude, agy };
