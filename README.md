# artdrop

The TypeScript **Publisher** (ADR 0001, ADR 0002): writes **Artifacts** into a **Site** repository through GitHub's API.

## Install

On Node 22 or later:

```sh
npm install -g artdrop     # or: pnpm add -g artdrop
artdrop publish <file|dir|-> [name] [--site <name>] [--json]
```

`npx artdrop <command>` runs it without installing it. Agents need the installed one: the skill calls `artdrop` by name.

From a checkout, for a version that isn't on npm:

```sh
mise trust && mise install        # Node and pnpm, pinned in mise.toml
pnpm install --frozen-lockfile
pnpm run build
pnpm pack --out ~/artdrop.tgz
cd ~ && npm install -g ./artdrop.tgz
```

Install from outside the checkout, as here: inside it, mise's npm installs into the Node pinned for the checkout, and `artdrop` may be missing everywhere else.

`npm uninstall -g artdrop` removes it.

## Set up

1. On GitHub, create a fine-grained token for your Site's repository only, with two permissions: Contents: **Read and write**, and Actions: **Read-only**.
2. `artdrop setup` asks for the Site and the token, and saves them.
3. `artdrop skill install` gives your agents the skill that tells them how to publish.
4. `artdrop status` checks the Site, the token and the skill at any time, publishing nothing.

`artdrop --help` lists the commands, and `artdrop <command> --help` a command's options. Run `artdrop skill install` again after updating `artdrop`: the skill is a copy, and `status` says when it is out of date.

In a checkout, [docs/setup.md](docs/setup.md) has the details, setting up from a script included.

## JSON output

With `--json`, every command but `setup` and `skill install` prints one JSON object on stdout instead of text, on one line:

| Command | Fields |
|---|---|
| `publish` | `site`, `slug`, `link`, `warnings` |
| `update` | `site`, `slug`, `link`, `changed` (false when the Artifact already was exactly this), `warnings` |
| `get` | `site`, `slug`, `dir` (absolute) |
| `delete` | `site`, `slug`, `link` |
| `list` | `site`, `total` (every match), `rows` of `slug`, `title`, `updated` (ISO 8601), `link`; the rows are capped without `--all` |
| `status` | `ok`, `sites`, `skill`, `warnings`; each Site has `site`, `default`, `target` (`owner`, `repo`, `branch`), `visibility` (`private`, `public`, or null when unknown), `token` (`source`, or null and an `error`), `checks` of `name`, `outcome` (`ok`, `failed`, `skipped`) and the `error` of a failed one, and `ok`; `skill` has the `path` checked, its `state` (`current`, `outdated`, `missing`, `unreadable`) and an `error` when it can't be read or an install there would be refused, and never changes the outer `ok` |

`site` is the Site's configured name. Exit codes are the same as without `--json`. A command that fails prints nothing on stdout and says why on stderr; only a `status` whose checks failed still prints its object, with `ok` false.

## Development

Node runs the TypeScript directly, with no build step. `pnpm run sandbox <command>` tries a command against a fake GitHub (`scripts/sandbox.ts`); `node src/cli.ts <command>` is the real thing, on this machine's own Sites. Only the npm package is compiled, into the one file `dist/cli.js` (`tsdown.config.ts`).

- `src/cli.ts`: the command line (arguments, output contract, exit codes).
- `src/help.ts`: the help and usage lines, made from the commands in `src/cli.ts`.
- `src/input-files.ts`: reads publish's and update's input from disk, or publish's from stdin.
- `src/setup.ts`, `src/setup-prompts.ts`: `artdrop setup`, saving a Site and its token, and the questions it asks in a terminal.
- `src/status.ts`: the report of `artdrop status`, which `setup` ends with.
- `src/skill.ts`: `artdrop skill install`, copying the agent skill in `skill/`, and the check of that copy in `artdrop status`.
- `src/replace-file.ts`: writes the config, a token file or a skill file whole.
- `src/core/`: the Publisher core: operations, input rules, publish checks and the change and deploy protocols; the `Repo` port (`repo.ts`) is what the adapter implements.
- `src/github.ts`: the GitHub adapter, the only module that talks to GitHub.
- `src/config.ts`: the Publisher config: the named Sites and which one a command targets, token lookup, environment hooks.
- `src/credentials.ts`: the tokens stored on this machine, in the OS keyring or in user-only files.

Site facts are not here: each Site declares them in `site.config.json` at the root of its repository, read from the target branch through the API.

Token: the lookup order is `foundToken` in `src/config.ts`; setting one up on a new machine is `docs/setup.md`.

Checks: the commands are in `AGENTS.md` (Tooling commands). The tests run the real CLI as a process against a fake GitHub on 127.0.0.1 (`test/fake-github.ts`). The package has its own test, `test/package.smoke.ts`: it packs the build, installs it and runs the installed binary the same way.

Eval: `pnpm run eval` checks the agent skill, which no test can: it gives real agents a few requests, against the same fake GitHub. See `evals/README.md`.
