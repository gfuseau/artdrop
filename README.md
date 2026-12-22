# artdrop

A free and simple tool for publishing web pages, with no vendor lock-in. Bring your own design guidelines.

You, or your AI agent, give it an HTML file or a folder (an **Artifact**). It goes into your own GitHub repository (your **Site**), is deployed to your own Cloudflare account, and you get a permanent **Link** to share.

```text
You: "Turn these notes into a page and publish it with artdrop."
```

Or run it directly:

```sh
artdrop publish report.html             # https://pages.example.com/rqyh7s2j/
artdrop publish ./photos trip-notes     # https://pages.example.com/trip-notes/
```

## Why

- **Free, within plan limits.** Uses GitHub and Cloudflare Workers Static Assets, both with free tiers subject to their limits. A `*.workers.dev` address costs nothing; only a custom domain costs money.
- **Yours.** Plain files in your own GitHub repo, served from your own Cloudflare account, with git for history. The machine you publish from needs only access to that repo on GitHub: no clone, and no Cloudflare credentials.
- **Simple.** A handful of commands, for one Site or several. `artdrop` waits for the deploy, so a Link works as soon as you get it.
- **Bring your own guidelines.** The bundled skill tells agents how to publish, never how a page should look. Visual design comes from your own style or design skill, or else from your agent harness's own artifact guidelines.

## How it works

```text
you or your agent -> artdrop -> your Site repo (GitHub API) -> Actions deploy -> Cloudflare -> Link
```

1. `artdrop` checks your HTML file, folder (`index.html` at its top), or stdin (`-`).
2. It writes one atomic commit to your Site repo (updating `artifacts.json` at the repo root) over GitHub's API.
3. Your repo's GitHub Actions workflow deploys the static files to Cloudflare on push.
4. `artdrop` waits for that workflow run to succeed and prints the live Link.

## Get started

Tell your agent:

```text
Set me up with artdrop, following https://github.com/gfuseau/artdrop/blob/main/docs/setup.md
```

Or follow the [setup guide](https://github.com/gfuseau/artdrop/blob/main/docs/setup.md) yourself. It takes about ten minutes and needs free GitHub and Cloudflare accounts, Node 22 or later, and `git` (`gh` recommended). Tested on Linux only for now.

## Commands

| Command | What it does |
|---|---|
| `artdrop publish <file\|dir\|-> [name]` | Publish an HTML file, a folder with `index.html`, or stdin (`-`); random Link or Named Link |
| `artdrop update <slug> <file\|dir>` | Replace an Artifact's files in place, keeping its Link (no commit if unchanged) |
| `artdrop get <slug> <dir>` | Copy an Artifact's files into a new or empty local folder |
| `artdrop delete <slug>` | Take an Artifact down so its Link stops working (no confirmation) |
| `artdrop list [words...] [--all]` | List Artifacts and Links, newest first (capped at 20 without `--all`) |
| `artdrop status` | Check Sites, token permissions, and the agent skill (publishes nothing) |
| `artdrop new-site <dir> <address>` | Write the files of a new Site, to put on GitHub |
| `artdrop setup` | Add or change a Site and its GitHub token |
| `artdrop skill install` | Install or update the bundled agent skill |

`<slug>` is the last segment of a Link (`demo` in `https://pages.example.com/demo/`). Site commands accept `--site <name>` (or `ARTDROP_SITE`) and `--json`. Run `artdrop <command> --help` for options.

## What to know

- **Unlisted, not private.** Anyone with a Link can open it; there is no login. Random Links are 8-character unguessable slugs, while Named Links are guessable by design.
- **Public Site repos expose Links.** Public repos work (with a warning from `status`), but anyone can browse every slug on GitHub. Keep your Site repo private for Unlisted Links.
- **Git history keeps deleted files.** Every file in a published folder (including dotfiles) is committed, and `delete` does not erase past commits.
- **Secret-like filenames are refused.** Files named like secrets (`.env`, `.env.*`, `.npmrc`, `credentials*`, SSH keys, `*.pem`, `*.key`, etc.) and symlinks inside folders are refused before commit. Missing `<title>`, `viewport`, or `og:` tags in `index.html` produce warnings; `{{ARTIFACT_LINK}}` in `index.html` is replaced with the page's Link by `publish` and `update`.

## JSON output

With `--json`, every command but `new-site`, `setup` and `skill install` prints one JSON object on stdout instead of text, on one line:

| Command | Fields |
|---|---|
| `publish` | `site`, `slug`, `link`, `warnings` |
| `update` | `site`, `slug`, `link`, `changed` (false when the Artifact already was exactly this), `warnings` |
| `get` | `site`, `slug`, `dir` (absolute) |
| `delete` | `site`, `slug`, `link` |
| `list` | `site`, `total` (every match), `rows` of `slug`, `title`, `updated` (ISO 8601), `link`; the rows are capped without `--all` |
| `status` | `ok`, `sites`, `skill`, `warnings`; each Site has `site`, `default`, `target` (`owner`, `repo`, `branch`), `visibility` (`private`, `public`, or null when unknown), `linkBase` (the Site's address, `https://<host>`, or null when unknown), `token` (`source`, or null and an `error`), `checks` of `name`, `outcome` (`ok`, `failed`, `skipped`) and the `error` of a failed one, and `ok`; `skill` has the `path` checked, its `state` (`current`, `outdated`, `missing`, `unreadable`) and an `error` when it can't be read or an install there would be refused, and never changes the outer `ok` |

`site` is the Site's configured name. Exit codes are the same as without `--json`. A command that fails prints nothing on stdout and says why on stderr; only a `status` whose checks failed still prints its object, with `ok` false.

## Development

Node runs TypeScript directly with no dev build step; only the npm package compiles into `dist/cli.js` (`tsdown.config.ts`).

- `pnpm run sandbox <command>`: run the CLI against an in-memory fake GitHub (no command opens a shell with `artdrop` on `PATH`). Running `node src/cli.ts` directly uses your real configured Sites.
- `pnpm run typecheck && pnpm run lint && pnpm test`: type check, module boundaries, tests.
- `pnpm run build && pnpm run smoke`: pack, install, and smoke-test the npm package.
- `pnpm run eval`: run the agent skill against real agents (paid runs; see [evals/README.md](https://github.com/gfuseau/artdrop/blob/main/evals/README.md)).

Docs: [VISION.md](https://github.com/gfuseau/artdrop/blob/main/VISION.md), [GLOSSARY.md](https://github.com/gfuseau/artdrop/blob/main/GLOSSARY.md), [CODING_STANDARDS.md](https://github.com/gfuseau/artdrop/blob/main/CODING_STANDARDS.md), [AGENTS.md](https://github.com/gfuseau/artdrop/blob/main/AGENTS.md).

Contributing and security: [CONTRIBUTING.md](https://github.com/gfuseau/artdrop/blob/main/CONTRIBUTING.md), [SECURITY.md](https://github.com/gfuseau/artdrop/blob/main/SECURITY.md).

### Installing from a checkout

```sh
mise trust && mise install        # Node and pnpm, pinned in mise.toml
pnpm install --frozen-lockfile
pnpm run build
pnpm pack --out ~/artdrop.tgz
cd ~ && npm install -g ./artdrop.tgz
```

Install from outside the checkout, as above: inside it, mise's `npm` installs into the Node pinned for the checkout, and `artdrop` may be missing everywhere else.
