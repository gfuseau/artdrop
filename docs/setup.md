# Setting up a publishing machine

What a machine needs before an agent can publish Artifacts with the Publisher (ADR 0001), once there is a Site: the Quick start in `README.md` makes one, and is the short way through all of this. The Publisher talks to GitHub's API with a token; it needs no clone of the Site repo.

## 1. Install artdrop

On Node 22 or later. Tested on Linux only so far:

```sh
npm install -g artdrop     # or: pnpm add -g artdrop
```

`npx artdrop <command>` runs it without installing it, which is enough for the steps below but not for agents: the skill calls `artdrop` by name.

To install a version that isn't on npm, from a checkout, see Installing from a checkout in `README.md`.

## 2. Create the token

Optional on your own machine: where `gh` is signed in, artdrop can use its sign-in. That one reaches every repository you have, so on a server or a shared machine create a token for the Site alone.

On GitHub: Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.

- **Resource owner**: your GitHub account. **Repository access**: only select repositories → your **Site** repository (for several Sites, one token each or one for all of them).
- **Repository permissions**: Contents: **Read and write**; Actions: **Read-only**. Nothing else (Metadata read is added automatically).
- **Expiration**: fine-grained tokens expire. Pick a date and write it down where you will see it (a calendar entry): after it, every command fails with GitHub's own auth message and the fix is a new token saved the same way.

One token per machine keeps a lost machine's token revocable on its own.

## 3. Set up the Site

```sh
artdrop setup
```

In a terminal it asks for the Site's name, its `owner/repo`, the branch it deploys from, whether it is the default Site, and the token, which stays hidden. It then saves them and checks the token on GitHub, as `artdrop status` does (step 4). Run it again to add a Site, or to change one or its token. A Site's name has the format of a Named Link.

Without a terminal, or in a script, give the answers as options and pipe the token in. No command takes a token as an option.

```sh
artdrop setup --site main --repo your-name/your-site --token-stdin < token.txt
```

- `--branch <branch>`: if left out, the branch the Site already has, or `main` for a new one.
- `--default`: make it the default Site. The first one becomes it anyway.
- `--shared-token`: use one token for every Site instead of one per Site. This Site's own stored token is removed.
- Without `--token-stdin`, it keeps the token already found on the machine, `gh`'s included, and fails if there is none.

Which Site a command targets is `targetSite` in `src/config.ts`, and which token it uses is `foundToken` there; `artdrop status` shows both for every Site. `setup` itself ignores `ARTDROP_SITE`. `gh`'s own token is the last one looked for.

The Sites (`config.json`) and the stored tokens live in one folder: `~/.config/artdrop` by default on Linux (`configFolder` in `src/config.ts` says where elsewhere). Tokens go to the OS keyring. Without one (a headless server) they are files in `credentials/` in the same folder, readable by you only; one that other users can read is refused.

A token saved while there is no keyring (over SSH to a desktop, say) goes to a file, and an older one in the keyring still wins once the keyring is back.

## 4. Check it works

```sh
artdrop status
```

For every Site (or the one in `--site` or `ARTDROP_SITE`), it says where the token comes from and whether the repository is private or public, then uses each permission the Publisher needs once. It publishes nothing: its one write is a blob no commit holds. Exit 0 means a Publish will not fail on permissions; otherwise it exits 1, and each failed check says what to fix.

A **public** repository works too, and gets a notice: its Artifacts stay `noindex`, but anyone can find their Links on GitHub, so they are not strictly Unlisted.

Its last line is about the agent skill (step 5): up to date, out of date or not installed. That never changes the exit code.

## 5. Install the skill

Agents publish through the skill in `skill/`, which says how each command behaves and what a failure means. This copies it to `~/.agents/skills/artdrop` and, when `~/.claude` exists, links `~/.claude/skills/artdrop` to that copy, since Claude Code reads its skills there:

```sh
artdrop skill install
```

- `--target <dir>`: the skill's own folder, for an agent that reads its skills elsewhere. Nothing is linked then.
- What is already at `~/.claude/skills/artdrop` is left alone, with a warning. Run the command again if you install Claude Code later.
- Run it again after updating `artdrop`, to update the skill too. `artdrop status` says when the copy in `~/.agents/skills/artdrop` is out of date; it doesn't know of one installed elsewhere with `--target`.
- A folder that holds something else is refused. `--force` overwrites the files of the same name and keeps the others.
- A symlink is always refused: remove it first.
