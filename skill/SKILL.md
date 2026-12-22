---
name: artdrop
description: Publishes web pages to the user's own Site and returns a Link, with the artdrop CLI. Use when the user names artdrop, or asks to publish, update, copy, delete or find a page on their own Site or domain. A plain "artifact" means the harness's own artifacts, not this.
---

# artdrop

Publishes an **Artifact** (one HTML file, or a folder with an `index.html`) to a **Site** the user owns, and prints its **Link**.

```sh
artdrop publish <file|dir> [name]        # a random Link, or a Named one; a taken name is refused
artdrop publish - [name] <<'HTML'        # a page you generate, with no temporary file
artdrop update <slug> <file|dir>         # replaces the whole Artifact, same Link
artdrop get <slug> <new dir>             # a copy of its files, to edit and `update`
artdrop delete <slug>
artdrop list [words]                     # latest pages (slugs and Links), or matches by slug or title
artdrop status                           # the Sites; other commands take --site <name>, or use the default
```

- `<slug>` is the Link's last path segment.
- Name a Link only when the user wants a readable one, and tell them it can be guessed.

## Before publishing

- **Every file in the folder is published**, hidden ones included, and git history keeps it even after a delete. When some don't belong, publish a copy without them and tell the user.
- **A sensitive page on a Site whose repository is public** (`status` says): ask first.
- **Writing or editing a page**: read [authoring.md](authoring.md) first.
- **Publishing photos, scans or PDF pages**: read [media.md](media.md) first.

## After running

- `publish`, `update` and `delete` wait until the change is live: usually about a minute, up to 45. Run them in the background, or with a long timeout.
- An `artdrop: warning:` is about the page, already published: on a page you wrote, fix it with an `update`; on the user's own, tell them.
- **Not confirmed live**, or cut off: running it again could publish twice. Look with `list`, and give the user the Link it prints as not confirmed, with the run's URL if there is one.

## Setting up

- **No Site yet**: follow the [setup guide](https://github.com/gfuseau/artdrop/blob/main/docs/setup.md), which says what to do and what to ask the user for. The installed package has a copy: `$(npm root -g)/artdrop/docs/setup.md`, or `pnpm root -g` for pnpm.
- **No valid GitHub token**: ask the user to run `artdrop setup` in their own terminal: it hides the token, which stays out of the conversation. You can save one from a file: `artdrop setup --site <name> --repo <owner/repo> --token-stdin < <file>`.
