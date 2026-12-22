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
- **Yours.** Plain files in your own GitHub repo, served from your own Cloudflare account, with git for history. The machine you publish from needs only a GitHub token for that repo: no clone, and no Cloudflare credentials.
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

## Quick start

Requires **Node 22 or later**, a GitHub account, and a Cloudflare account. **Tested on Linux only for now**; macOS and Windows are untested.

### Install

```sh
npm install -g artdrop     # or: pnpm add -g artdrop
```

`npx artdrop <command>` works without installing, but agents need a global install because the skill calls `artdrop` by name. Remove with `npm uninstall -g artdrop`. To install from a local checkout, see [Installing from a checkout](#installing-from-a-checkout).

### 1. Set up a Site repository

A ready-made Site template repository is coming, but is not available yet. For now, create a GitHub repository (private, or anyone can find your Links on GitHub) with an initial commit on its deploy branch (usually `main`) meeting this contract:

- **`site.config.json`** at the repo root:
  ```json
  { "linkBase": "https://pages.example.com", "artifactFolder": "site", "maxFileMiB": 25, "deployWorkflow": "site.yml" }
  ```
  - `linkBase`: `https://<host>` with no path or trailing slash (`*.workers.dev` or your custom domain); Links are `<linkBase>/<slug>/`.
  - `artifactFolder`: relative path (no leading or trailing slash) deployed as the Site; each Artifact lives in `<artifactFolder>/<slug>/`.
  - `maxFileMiB`: positive number, maximum size per file in MiB.
  - `deployWorkflow`: filename under `.github/workflows/` that deploys the branch.
- **Artifact folder (`<artifactFolder>/`)**: one sub-folder per Artifact (`index.html` and any **Media** beside it). Top-level files you place here (`index.html`, `404.html`, `robots.txt`, `_headers`) belong to the Site. `artdrop` does not keep search engines out: have `_headers` send `X-Robots-Tag: noindex` for that. The names of these files (with or without extension) and anything starting with `_` or `.` are **Reserved names**, refused as Named Links.
- **Deploy workflow (`.github/workflows/<deployWorkflow>`)**: runs on `push` to the deploy branch and deploys `<artifactFolder>` to Cloudflare Workers Static Assets (using Cloudflare secrets stored in GitHub Actions). `artdrop` polls this workflow's run for each commit it pushes.
- **`artifacts.json`** at the repo root: managed automatically by `artdrop` (outside `<artifactFolder>`, so never deployed); no need to create it beforehand.

### 2. Create a GitHub token

GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.

- **Repository access:** Only select repositories → your Site repo (or all of them for a shared token).
- **Permissions:** **Contents: Read and write** and **Actions: Read-only** (Metadata: Read is added automatically).
- Fine-grained tokens expire; note the date.

### 3. Configure and install the skill

```sh
artdrop setup          # asks for Site name, owner/repo, branch, and hidden token; checks permissions
artdrop skill install  # copies the skill to ~/.agents/skills/artdrop
```

`setup` stores config in `~/.config/artdrop` (on Linux) and tokens in the OS keyring (or a `0600` file on headless machines); for scripted setup, see [docs/setup.md](https://github.com/gfuseau/artdrop/blob/main/docs/setup.md).

`skill install` also links `~/.claude/skills/artdrop` to `~/.agents/skills/artdrop` when `~/.claude` exists; pass `--target <dir>` for one other folder instead. Re-run it after updating `artdrop`.

### 4. Publish your first page

```sh
artdrop publish page.html             # random Link
artdrop publish ./my-folder demo      # Named Link: https://pages.example.com/demo/
```

`publish` waits for the deploy to finish (usually a few minutes) and prints the Link on stdout. Run `artdrop status` any time to check Sites, tokens, and the skill without publishing.

## Commands

| Command | What it does |
|---|---|
| `artdrop publish <file\|dir\|-> [name]` | Publish an HTML file, a folder with `index.html`, or stdin (`-`); random Link or Named Link |
| `artdrop update <slug> <file\|dir>` | Replace an Artifact's files in place, keeping its Link (no commit if unchanged) |
| `artdrop get <slug> <dir>` | Copy an Artifact's files into a new or empty local folder |
| `artdrop delete <slug>` | Take an Artifact down so its Link stops working (no confirmation) |
| `artdrop list [words...] [--all]` | List Artifacts and Links, newest first (capped at 20 without `--all`) |
| `artdrop status` | Check Sites, token permissions, and the agent skill (publishes nothing) |
| `artdrop setup` | Add or change a Site and its GitHub token |
| `artdrop skill install` | Install or update the bundled agent skill |

`<slug>` is the last segment of a Link (`demo` in `https://pages.example.com/demo/`). Site commands accept `--site <name>` (or `ARTDROP_SITE`) and `--json`. Run `artdrop <command> --help` for options.

## What to know

- **Unlisted, not private.** Anyone with a Link can open it; there is no login. Random Links are 8-character unguessable slugs, while Named Links are guessable by design.
- **Public Site repos expose Links.** Public repos work (with a warning from `status`), but anyone can browse every slug on GitHub. Keep your Site repo private for Unlisted Links.
- **Git history keeps deleted files.** Every file in a published folder (including dotfiles) is committed, and `delete` does not erase past commits.
- **Secret-like filenames are refused.** Files named like secrets (`.env`, `.env.*`, `.npmrc`, `credentials*`, SSH keys, `*.pem`, `*.key`, etc.) and symlinks inside folders are refused before commit. Missing `<title>`, `viewport`, or `og:` tags in `index.html` produce warnings; `{{ARTIFACT_LINK}}` in `index.html` is replaced with the page's Link by `publish` and `update`.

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

Node runs TypeScript directly with no dev build step; only the npm package compiles into `dist/cli.js` (`tsdown.config.ts`).

- `pnpm run sandbox <command>`: run the CLI against an in-memory fake GitHub (no command opens a shell with `artdrop` on `PATH`). Running `node src/cli.ts` directly uses your real configured Sites.
- `pnpm run typecheck && pnpm run lint && pnpm test`: type check, module boundaries, tests.
- `pnpm run build && pnpm run smoke`: pack, install, and smoke-test the npm package.
- `pnpm run eval`: run the agent skill against real agents (paid runs; see [evals/README.md](https://github.com/gfuseau/artdrop/blob/main/evals/README.md)).

Docs: [VISION.md](https://github.com/gfuseau/artdrop/blob/main/VISION.md), [GLOSSARY.md](https://github.com/gfuseau/artdrop/blob/main/GLOSSARY.md), [CODING_STANDARDS.md](https://github.com/gfuseau/artdrop/blob/main/CODING_STANDARDS.md), [AGENTS.md](https://github.com/gfuseau/artdrop/blob/main/AGENTS.md).

### Installing from a checkout

```sh
mise trust && mise install        # Node and pnpm, pinned in mise.toml
pnpm install --frozen-lockfile
pnpm run build
pnpm pack --out ~/artdrop.tgz
cd ~ && npm install -g ./artdrop.tgz
```

Install from outside the checkout, as above: inside it, mise's `npm` installs into the Node pinned for the checkout, and `artdrop` may be missing everywhere else.
