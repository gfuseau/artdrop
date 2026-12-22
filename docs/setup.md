# Setting up artdrop

From nothing to a published page. You can do it yourself, or tell your agent to follow this guide. **You** marks the steps an agent must leave to the person; the agent does the rest.

Already have a Site? Jump to [Connecting a machine to an existing Site](#connecting-a-machine-to-an-existing-site).

## Requirements

You need a [GitHub](https://github.com/signup) account, a [Cloudflare](https://dash.cloudflare.com/sign-up) account (both free), and on your machine:

- **Node 22 or later.** Tested on Linux only for now; macOS and Windows are untested.
- **`git`**, with your name and email set.
- **[`gh`](https://cli.github.com)**, signed in, with the `workflow` scope. Check with `gh auth status`:
  - Not installed: [install it](https://github.com/cli/cli#installation), or see [Without gh](#without-gh).
  - Not signed in: **you** run `gh auth login --web --git-protocol https --scopes workflow` in your own terminal, open the link it shows, and type its code.
  - Signed in without that scope: **you** run `gh auth refresh --scopes workflow`, the same way.

## 1. Install

artdrop is not on npm yet: `npm install artdrop` and `npx artdrop` don't work. Until then, install it from its repository:

```sh
git clone https://github.com/gfuseau/artdrop.git && cd artdrop
npx -y pnpm@12 install --frozen-lockfile
npx -y pnpm@12 run build
npm pack
cd .. && npm install -g ./artdrop/artdrop-*.tgz
```

A global install, because agents call `artdrop` by name. You can delete the `artdrop` folder afterwards.

## 2. Gather what only you can give

An agent should ask for all of it at once:

- **A name for the Site**, such as `pages`: lowercase letters, digits and hyphens. It becomes the repository's name and the first part of every Link. Pick one that no Worker in your Cloudflare account has: the deploy would replace that Worker.
- **Your account ID and your `workers.dev` subdomain** (`alice` in `alice.workers.dev`), both on Cloudflare's [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) page. A new Cloudflare account may have to choose its subdomain there first.
- **A Cloudflare API token**: open [this form](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=artdrop), already filled in with the one permission it needs (Workers Scripts: Edit). Change **All accounts** to your own account, and create it. Keep it for step 3, and **never paste it in a chat with an agent**. For an address on your own domain it needs more: see [Your own domain](#your-own-domain).

## 3. Create your Site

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

## 4. Connect artdrop and your agents

```sh
artdrop setup --site main --repo <your GitHub name>/pages < /dev/null
artdrop skill install
```

- `main` is what artdrop calls this Site on this machine, for `--site main` when you have several.
- `setup` checks that everything works. It uses `gh`'s own sign-in, so there is no token to create; `< /dev/null` keeps it from asking questions. On a server or a shared machine, give it [a token of its own](#a-limited-github-token) instead, which reaches only this repository.
- `skill install` copies the agent skill to `~/.agents/skills/artdrop` and, when `~/.claude` exists, links it for Claude Code. Run it again after updating `artdrop`.
- `artdrop status` repeats the checks at any time, and publishes nothing.

## 5. Publish your first page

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
4. **You** push, from the new folder in your own terminal: `git remote add origin <its SSH URL>`, then `git push -u origin main`. This needs an [SSH key on GitHub](https://docs.github.com/en/authentication/connecting-to-github-with-ssh). The repository's **Actions** tab shows the deploy.
5. **You** connect artdrop with [a limited token](#a-limited-github-token). Then run `artdrop skill install`, and step 5.

### A limited GitHub token

`gh`'s sign-in reaches every repository you have. On a server, a shared machine, or without `gh`, create a token for the Site alone. One token per machine keeps a lost machine's token revocable on its own.

Keep it as safe as the Cloudflare token: whoever can push to a Site's repository can change what its deploy runs, and so reach the Cloudflare token too.

**You** create it on GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.

- **Resource owner:** your GitHub account. **Repository access:** Only select repositories → your Site's (for several Sites, one token each or one for all of them).
- **Repository permissions:** **Contents: Read and write** and **Actions: Read-only**. Nothing else (Metadata read is added automatically).
- **Expiration:** fine-grained tokens expire. Pick a date and note it where you will see it (a calendar entry): after it, every command fails with GitHub's own auth message, and the fix is a new token saved the same way.

Then **you** run `artdrop setup` in your own terminal, which asks for the token and hides it (see [`artdrop setup` and several Sites](#artdrop-setup-and-several-sites) for scripted setup and [Config and tokens on disk](#config-and-tokens-on-disk) for where it is stored).

## Connecting a machine to an existing Site

The Publisher talks to GitHub's API with a token; it needs no clone of the Site repository and no Cloudflare credentials. On a machine with Node 22 or later:

1. [Install `artdrop`](#1-install).
2. Sign in with `gh`, or create [a limited GitHub token](#a-limited-github-token) (recommended on a server or shared machine).
3. Run `artdrop setup` (or its scripted form below) and verify with `artdrop status`.
4. Run `artdrop skill install` if agents will publish from this machine.

## Reference

### `artdrop setup` and several Sites

In a terminal, `artdrop setup` asks for the Site's name, its `owner/repo`, the branch it deploys from, whether it is the default Site, and the token, which stays hidden. It then saves them and checks the token on GitHub, as `artdrop status` does. Run it again to add a Site, or to change one or its token. A Site's name has the format of a Named Link.

Without a terminal, or in a script, give the answers as options and pipe the token in. No command takes a token as an option.

```sh
artdrop setup --site main --repo your-name/your-site --token-stdin < token.txt
```

- `--branch <branch>`: if left out, the branch the Site already has, or `main` for a new one.
- `--default`: make it the default Site. The first one becomes it anyway.
- `--shared-token`: use one token for every Site instead of one per Site. This Site's own stored token is removed.
- Without `--token-stdin`, it keeps the token already found on the machine, `gh`'s included, and fails if there is none.

Which Site a command targets is `targetSite` in [`src/config.ts`](https://github.com/gfuseau/artdrop/blob/main/src/config.ts), and which token it uses is `foundToken` there; `artdrop status` shows both for every Site. `setup` itself ignores `ARTDROP_SITE`. `gh`'s own token is the last one looked for.

### Config and tokens on disk

The Sites (`config.json`) and stored tokens live in one folder: `~/.config/artdrop` by default on Linux (`configFolder` in [`src/config.ts`](https://github.com/gfuseau/artdrop/blob/main/src/config.ts) says where elsewhere). Tokens go to the OS keyring. Without one (a headless server), they are files in `credentials/` in the same folder, readable by you only; one that other users can read is refused.

A token saved while there is no keyring (over SSH to a desktop, say) goes to a file, and an older one in the keyring still wins once the keyring is back.

### `artdrop status`

For every Site (or the one in `--site` or `ARTDROP_SITE`), `artdrop status` says where the token comes from and whether the repository is private or public, then uses each permission the Publisher needs once. Its one write is a blob no commit holds. Exit 0 means a Publish will not fail on permissions; otherwise it exits 1, and each failed check says what to fix.

A **public** repository works too, and gets a notice: its Artifacts stay `noindex`, but anyone can find their Links on GitHub, so they are not strictly Unlisted.

Its last line is about the agent skill: up to date, out of date, or not installed. That never changes the exit code.

### `artdrop skill install`

Agents publish through the bundled skill (`skill/`), which says how each command behaves and what a failure means.

- `--target <dir>`: the skill's own folder, for an agent that reads its skills elsewhere. Nothing is linked for Claude Code then.
- What is already at `~/.claude/skills/artdrop` is left alone, with a warning. Run `artdrop skill install` again if you install Claude Code later.
- `artdrop status` says when the copy in `~/.agents/skills/artdrop` is out of date; it doesn't know of one installed elsewhere with `--target`.
- A folder that holds something else is refused. `--force` overwrites the files of the same name and keeps the others.
- A symlink is always refused: remove it first.

## What a Site repository needs

`artdrop new-site` writes all of this (the Starter kit). It matters only if you change a Site or build your own:

- **`site.config.json`** at the root:
  - `linkBase`: `https://<host>`, with no path or trailing slash. Links are `<linkBase>/<slug>/`.
  - `artifactFolder`: the folder that is deployed, with a sub-folder per Artifact.
  - `maxFileMiB`: the largest file allowed, in MiB. Cloudflare's own limit is 25.
  - `deployWorkflow`: the file in `.github/workflows/` that deploys the branch on every push. `artdrop` waits for its run.
- **The Site's own files**, at the top of `artifactFolder`: `index.html`, `404.html`, `robots.txt`, and `_headers`, which keeps search engines out with `X-Robots-Tag: noindex`. Their names, and any that start with `_` or `.`, are **Reserved names**, refused as Named Links.
- **`artifacts.json`** at the root: the list of Artifacts, which `artdrop` creates and updates.

A Site has its own copy of these files: updating `artdrop` never changes them.
