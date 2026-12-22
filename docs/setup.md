# Setting up a publishing machine

What a machine needs before an agent can publish Artifacts with the Publisher (ADR 0001). The Publisher talks to GitHub's API with a token; it needs no clone of the Site repo.

## 1. Create the token

On GitHub: Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.

- **Resource owner**: your GitHub account. **Repository access**: only select repositories → your **Site** repository (for several Sites, one token each or one for all of them).
- **Repository permissions**: Contents: **Read and write**; Actions: **Read-only**. Nothing else (Metadata read is added automatically).
- **Expiration**: fine-grained tokens expire. Pick a date and write it down where you will see it (a calendar entry): after it, every command fails with GitHub's own auth message and the fix is a new token saved the same way.

One token per machine keeps a lost machine's token revocable on its own.

## 2. Name the Site and save the token

The Site config and the stored tokens live in one folder: `artdrop/` under `XDG_CONFIG_HOME` when that is set, else the OS's usual place (`configFolder` in `src/config.ts`; `~/.config/artdrop` on Linux). `config.json` in it names each Site and the default one:

```json
{
	"default": "main",
	"sites": {
		"main": { "owner": "your-name", "repo": "your-site", "branch": "main" }
	}
}
```

A Site's name has the format of a Named Link. A command targets the Site given with `--site <name>`, else the one in `ARTDROP_SITE`, else the default (`targetSite` in `src/config.ts`).

The token is looked up in the order `foundToken` in `src/config.ts` gives. One stored for a Site beats the one shared by every Site, `ARTDROP_GITHUB_TOKEN` beats both, and `gh`'s own token is a fallback only: it is broader than this one.

Stored tokens go to the OS keyring. Without one (a headless server) they are files in `credentials/` in the same folder, `site-<name>.token` for one Site or `shared.token`. A file other users can read is refused. To store one by hand on Linux:

```sh
mkdir -p -m 700 ~/.config/artdrop/credentials
install -m 600 /dev/null ~/.config/artdrop/credentials/site-main.token
# paste the token, then Enter and Ctrl-D (it stays out of the shell history):
cat > ~/.config/artdrop/credentials/site-main.token
```

## 3. Install Node, pnpm, and the Publisher's dependencies

```sh
cd <your checkout of artdrop>
mise trust && mise install        # Node and pnpm, pinned in mise.toml
pnpm install --frozen-lockfile    # pinned in pnpm-lock.yaml
```

## 4. Check it works

```sh
cd <checkout> && pnpm run check-token
```

It checks the default Site (or the one in `ARTDROP_SITE`) with the Publisher's own token lookup and publishes nothing (its one write leaves no branch moved). Exit 0 and "The token can do everything the Publisher needs" mean a Publish will not fail on permissions; otherwise it stops at the first failing step and names what to fix.

## 5. Install the skill

Agents publish through the skill in `skill/`, which says how each command behaves and what a failure means. Install it as a symlink:

```sh
ln -s <checkout>/skill ~/.agents/skills/gfuseau-artifact
```
