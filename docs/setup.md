# Setting up a publishing machine

What a machine needs before an agent can publish Artifacts with the Publisher (ADR 0001). The Publisher talks to GitHub's API with a token; it needs no clone of the Site repo.

## 1. Create the token

On GitHub: Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token.

- **Resource owner**: your GitHub account. **Repository access**: only select repositories → your **Site** repository (configured in `src/config.ts`).
- **Repository permissions**: Contents: **Read and write**; Actions: **Read-only**. Nothing else (Metadata read is added automatically).
- **Expiration**: fine-grained tokens expire. Pick a date and write it down where you will see it (a calendar entry): after it, every command fails with GitHub's own auth message and the fix is a new token saved the same way.

One token per machine keeps a lost machine's token revocable on its own.

## 2. Save it

The Publisher looks for the token in this order and uses the first it finds (the home is `src/config.ts`: `ENV`, `TOKEN_FILE`, `foundToken`):

1. the environment variable `ARTIFACT_GITHUB_TOKEN`;
2. the file `~/.config/artifact/token` (surrounding whitespace is trimmed). It must be mode 600: a file other users can read is refused;
3. `gh auth token`, if the GitHub CLI is logged in. A fallback only: `gh`'s own token is broader than this one.

```sh
mkdir -p ~/.config/artifact
install -m 600 /dev/null ~/.config/artifact/token
# paste the token, then Enter and Ctrl-D (it is not echoed to the screen history):
cat > ~/.config/artifact/token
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

It uses the Publisher's own token lookup and publishes nothing (its one write leaves no branch moved). Exit 0 and "The token can do everything the Publisher needs" mean a Publish will not fail on permissions; otherwise it stops at the first failing step and names what to fix.

## 5. Install the skill

Agents publish through the skill in `skill/`, which says how each command behaves and what a failure means. Install it as a symlink:

```sh
ln -s <checkout>/skill ~/.agents/skills/gfuseau-artifact
```
