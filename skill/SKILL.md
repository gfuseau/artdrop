---
name: gfuseau-artifact
description: Use when the user asks to publish, update, delete or find a "gfuseau artifact" (or names a.gfuseau.com), e.g. "publish a gfuseau artifact". A plain "artifact" means the harness's own artifacts, not this.
---

# gfuseau-artifact

Publishes an **Artifact** (a self-contained web page) to the user's own **Site** and gives back a **Link**. Every Artifact is **Unlisted**: anyone holding the Link can open it, nobody can discover it.

`artifact` below means `node <checkout>/src/cli.ts`, where `<checkout>` is the `artdrop` checkout this skill folder (`<checkout>/skill`) is symlinked from. It is not on PATH. Run it from anywhere: it talks to GitHub's API with the user's token, after `pnpm install --frozen-lockfile` once in `<checkout>`. A machine that has never published needs the token set up first: see `<checkout>/docs/setup.md`. If a command fails with "no GitHub token", or an auth message from GitHub, tell the user to follow that guide; don't look for a token yourself.

Publish, update and delete only when the user asks. Each one goes live for anyone holding the Link.

## Commands

| Goal | Command |
|---|---|
| **Publish**, random Link (default) | `artifact publish <file\|dir>` |
| **Publish**, **Named** Link | `artifact publish <file\|dir> <name>` |
| Update (replaces the content at the same Link) | `artifact update <slug> <file\|dir>` |
| **Get** a copy of an Artifact's files to edit | `artifact get <slug> <dir>` |
| **Delete** (the Link stops working) | `artifact delete <slug>` |
| Find | `artifact list <words>` |

- `<slug>` is the Link's last path segment, e.g. `k3m9x2vp` in `…/k3m9x2vp/`.
- A single file is published as the Artifact's `index.html`. A folder needs a top-level `index.html`.
- A file over the Site's size limit (`maxFileMiB` in the target Site's `site.config.json`) is refused, naming it. Symlinks inside a folder are refused.
- Publish prototypes to a random Link, then Delete it once a version is chosen (Media stays in git history: media.md, Privacy).
- Leave the Link random. Pass a name only when the user wants a readable Link (to share widely or print on a QR code). A Named Link is guessable, so say so when you use one. The name is lowercase letters, digits and single hyphens.
- Publishing a name that exists is refused: use `update`.
- To change an existing Artifact, `get` it first, edit, then `update`. `get` reads `main` through GitHub as it is now, and needs `<dir>` new or empty (missing parents are created); it prints that folder, absolute, last. That is a folder on disk, not a Link: never report it as one.
- `list <words>` shows only Artifacts whose slug or title contains every word, newest change first. Search with words; run bare `list` only when the user wants everything (it caps at 20, `--all` lifts the cap). "Last updated" comes from the last 100 commits on `main`, so an Artifact untouched for longer shows `-` and sorts last. With nothing to show it prints `no Artifacts yet` or `no Artifacts match` and succeeds.
- `update` with identical content prints `nothing changed` on stderr, the Link last, and deploys nothing. `delete <slug>` prints `deleted <slug>`, then the Link last.
- If another machine changed the same Artifact meanwhile, `update` and `delete` fail with a conflict and commit nothing: `get` it again and redo the edit.

## Pages you write

Read authoring.md before writing or editing a page: what makes a page good on this Site, the `<head>` tags a Link preview needs, where Media goes, and what `publish` and `update` warn about. When the Artifact includes photos, scans or PDF pages you prepare from originals, also read media.md before building.

## Reporting

- For `publish`, `update` and `delete` the last output line is the Link: report it verbatim, and after `delete` as deleted, never as a working Link. For `get` it is the directory. Take every Link from CLI output, never from memory or by assembling one.
- Check URLs with `curl -L`: `.html` paths answer 307 (`/<slug>/index.html` → `/<slug>/`).
- Exit 2 means nothing was attempted (wrong arguments or a malformed setting). On any non-zero exit, relay the message the CLI printed.
- A message about the deploy run (failed, cancelled, none appeared, gave up waiting) means the Link is not confirmed live: say that, with the Link the message names and the run URL. The Artifact may or may not be live.
- The commit has already landed, so do not re-run the command: `publish` would duplicate the Artifact or fail "taken" for a Named Link, and `update` with the same content deploys nothing.
- To retry, re-run the newest deploy run on `main` as the message says, never an older run: it would deploy an older Site.
