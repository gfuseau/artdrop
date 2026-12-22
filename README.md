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

## Quick start

From nothing to a published page. You can do it yourself, or tell your agent: *"Set me up with artdrop, following its README."* **You** marks the steps an agent must leave to the person; the agent does the rest.

You need a [GitHub](https://github.com/signup) account, a [Cloudflare](https://dash.cloudflare.com/sign-up) account (both free), and on your machine:

- **Node 22 or later.** Tested on Linux only for now; macOS and Windows are untested.
- **`git`**, with your name and email set.
- **[`gh`](https://cli.github.com)**, signed in, with the `workflow` scope. Check with `gh auth status`:
  - Not installed: [install it](https://github.com/cli/cli#installation), or see [Without gh](#without-gh).
  - Not signed in: **you** run `gh auth login --web --git-protocol https --scopes workflow` in your own terminal, open the link it shows, and type its code.
  - Signed in without that scope: **you** run `gh auth refresh --scopes workflow`, the same way.

### 1. Install

```sh
npm install -g artdrop     # or: pnpm add -g artdrop
```

A global install, because agents call `artdrop` by name. To install from a local checkout, see [Installing from a checkout](#installing-from-a-checkout).

### 2. Gather what only you can give

An agent should ask for all of it at once:

- **A name for the Site**, such as `pages`: lowercase letters, digits and hyphens. It becomes the repository's name and the first part of every Link. Pick one that no Worker in your Cloudflare account has: the deploy would replace that Worker.
- **Your account ID and your `workers.dev` subdomain** (`alice` in `alice.workers.dev`), both on Cloudflare's [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) page. A new Cloudflare account may have to choose its subdomain there first.
- **A Cloudflare API token**: open [this form](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=artdrop), already filled in with the one permission it needs (Workers Scripts: Edit). Change **All accounts** to your own account, and create it. Keep it for step 3, and **never paste it in a chat with an agent**. For an address on your own domain it needs more: see [Your own domain](#your-own-domain).

### 3. Create your Site

Your Site is a private GitHub repository that deploys itself to Cloudflare. With the Site's name for `pages` and your subdomain for `your-subdomain`:

```sh
artdrop new-site pages pages.your-subdomain.workers.dev
cd pages
git init -b main && git add -A && git commit -m "New Site"
gh repo create pages --private --source . --remote origin
gh secret set CLOUDFLARE_ACCOUNT_ID --body "<your account ID>"
```

**You** save the Cloudflare token, in your own terminal. It asks for the token and keeps it hidden:

```sh
gh secret set CLOUDFLARE_API_TOKEN --repo <your GitHub name>/pages
```

Then put it online, and wait for the first deploy, a minute or two:

```sh
gh auth setup-git
git push -u origin main
until run=$(gh run list --workflow site.yml --json databaseId --jq '.[0].databaseId // empty') && [ -n "$run" ]; do sleep 5; done
gh run watch --exit-status "$run"
```

| If | Then |
|---|---|
| The deploy fails on the token or the account | Set the wrong secret again (the token: **you**, as above), then `gh run rerun "$run"` |
| The last check says the address doesn't answer | Correct `linkBase` in `site.config.json`, commit and push |

Once it is online you can delete the local folder: `artdrop` writes to GitHub directly.

### 4. Connect artdrop and your agents

```sh
artdrop setup --site main --repo <your GitHub name>/pages < /dev/null
artdrop skill install
```

- `main` is what artdrop calls this Site on this machine, for `--site main` when you have several.
- `setup` checks that everything works. It uses `gh`'s own sign-in, so there is no token to create; `< /dev/null` keeps it from asking questions. On a server or a shared machine, give it [a token of its own](#a-limited-github-token) instead, which reaches only this repository.
- `skill install` copies the agent skill to `~/.agents/skills/artdrop` and, when `~/.claude` exists, links it for Claude Code. Run it again after updating `artdrop`.
- `artdrop status` repeats the checks at any time, and publishes nothing.

### 5. Publish your first page

```sh
artdrop publish page.html             # random Link
artdrop publish ./my-folder demo      # Named Link: https://pages.your-subdomain.workers.dev/demo/
```

It waits for the deploy, about half a minute, then prints the Link. `update` and `delete` wait too.

## Other ways to set up

### Your own domain

Use a domain that is already on your Cloudflare account: `artdrop new-site pages pages.example.com`. The Cloudflare token also needs, for that domain's zone, **Workers Routes: Edit** and **DNS: Edit**. Decide early, because a new address breaks the Links already shared.

### Without gh

1. Do steps 1 and 2, then the first three lines of step 3: `artdrop new-site`, `cd` and `git`.
2. **You** create an empty private repository on [github.com/new](https://github.com/new), with no README.
3. **You** add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets there, under **Settings → Secrets and variables → Actions**.
4. **You** push, in your own terminal: `git remote add origin <its SSH URL>`, then `git push -u origin main`. This needs an [SSH key on GitHub](https://docs.github.com/en/authentication/connecting-to-github-with-ssh). The repository's **Actions** tab shows the deploy.
5. **You** connect artdrop with [a limited token](#a-limited-github-token). Then run the rest of step 4, from `artdrop skill install`, and step 5.

### A limited GitHub token

**You** create it on GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.

- **Repository access:** Only select repositories → your Site's.
- **Permissions:** **Contents: Read and write** and **Actions: Read-only**.
- It expires: note the date.

Then **you** run `artdrop setup` in your own terminal, which asks for the token and hides it. It is kept in the OS keyring, or in a file only you can read when there is none. For scripts and several Sites, see [docs/setup.md](https://github.com/gfuseau/artdrop/blob/main/docs/setup.md).

## What a Site repository needs

`artdrop new-site` writes all of this. It matters only if you change a Site or build your own:

- **`site.config.json`** at the root:
  - `linkBase`: `https://<host>`, with no path or trailing slash. Links are `<linkBase>/<slug>/`.
  - `artifactFolder`: the folder that is deployed, with a sub-folder per Artifact.
  - `maxFileMiB`: the largest file allowed, in MiB. Cloudflare's own limit is 25.
  - `deployWorkflow`: the file in `.github/workflows/` that deploys the branch on every push. `artdrop` waits for its run.
- **The Site's own files**, at the top of `artifactFolder`: `index.html`, `404.html`, `robots.txt`, and `_headers`, which keeps search engines out with `X-Robots-Tag: noindex`. Their names, and any that start with `_` or `.`, are **Reserved names**, refused as Named Links.
- **`artifacts.json`** at the root: the list of Artifacts, which `artdrop` creates and updates.

A Site is a copy: updating `artdrop` never changes it.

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
