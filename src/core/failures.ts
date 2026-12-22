// Typed failures: what the Publisher core (and the adapter under it) throws
// when an operation can't be done. The CLI turns each kind into an exit code
// and a message on stderr; a future MCP server turns them into its own errors.
// Anything else thrown is a bug.

import type { Verb } from './change.ts';

export type FailureKind =
	// The input, name or folder given can't be used (bad file, taken name, a folder
	// that holds something else...): nothing committed or written.
	| 'refused'
	// The Publisher's own config (an environment variable, the configured Sites) is
	// malformed or lacks the Site asked for: nothing attempted.
	| 'config'
	// A file could not be written on this machine: one of get's (what it wrote is
	// removed), a stored token, the config, or the agent skill's.
	| 'filesystem'
	// No usable GitHub token.
	| 'auth'
	// GitHub answered an error the Publisher doesn't handle: shown as GitHub said it.
	| 'github'
	// The target branch kept moving under the change: nothing committed, try again.
	| 'conflict'
	// The Site config file is missing or malformed on the target branch.
	| 'site-config'
	// The Site's manifest is malformed, or of a version this Publisher doesn't know.
	| 'manifest'
	// The change is on the target branch, but its deploy run didn't confirm it live.
	| 'deploy-unconfirmed';

export class Failure extends Error {
	readonly kind: FailureKind;
	constructor(kind: FailureKind, message: string) {
		super(message);
		this.name = 'Failure';
		this.kind = kind;
	}
}

// The name is a valid one, but no Artifact has it (update, delete, get).
export class NoSuchArtifact extends Failure {
	readonly slug: string;
	constructor(slug: string) {
		super('refused', `no Artifact '${slug}'`);
		this.slug = slug;
	}
}

// An error answer from GitHub, with its HTTP status (0: no answer at all).
export class GitHubFailure extends Failure {
	readonly status: number;
	constructor(status: number, message: string) {
		super('github', message);
		this.status = status;
	}
}

// What the Publisher knows about a change that reached the target branch but
// is not confirmed live.
export interface Unconfirmed {
	verb: Verb;
	link: string;
	// Why it is not confirmed: the run's outcome and URL, or what went wrong.
	reason: string;
	// Where the safe retry is: the deploy workflow file (a Site fact) and the branch.
	workflow: string;
	branch: string;
}

// The change landed, but its deploy didn't confirm the Link live. It carries
// the facts; how to word them for a person (the safe retry included) is the
// caller's (the CLI's).
export class DeployUnconfirmed extends Failure {
	readonly facts: Unconfirmed;
	constructor(u: Unconfirmed) {
		super('deploy-unconfirmed', `${u.reason}\n${u.verb}: ${u.link} is not confirmed live`);
		this.facts = u;
	}
}
