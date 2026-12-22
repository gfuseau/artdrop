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
artdrop list <words>                     # finds slugs by slug or title
artdrop status                           # the Sites; other commands take --site <name>, or use the default
```

- `<slug>` is the Link's last path segment. For the Link of a listed slug, take the host from another Link of that Site, or from `linkBase` in the `site.config.json` of its repository.
- Name a Link only when the user wants a readable one, and tell them it can be guessed.

## Before publishing

- **Every file in the folder is published**, hidden ones included, and git history keeps it even after a delete. When some don't belong, publish a copy without them and tell the user.
- **A sensitive page on a Site whose repository is public** (`status` says): ask first.
- **Writing or editing a page**: read [authoring.md](authoring.md) first.
- **Publishing photos, scans or PDF pages**: read [media.md](media.md) first.

## After running

- `publish`, `update` and `delete` wait until the change is live: usually minutes, up to about 45. Run them in the background, or with a long timeout.
- An `artdrop: warning:` is about the page, already published: on a page you wrote, fix it with an `update`; on the user's own, tell them.
- **Not confirmed live**, or cut off: running it again could publish twice. Look with `list`, and give the user the Link as not confirmed, with the run's URL if there is one.

## Setting up

With no Site or no valid token, ask the user to run `artdrop setup` in their own terminal: it hides the token, which stays out of the conversation. They need a Site repository and a fine-grained GitHub token for it (Contents: Read and write, Actions: Read-only). You can save a token from a file, or replace an old one: `artdrop setup --site <name> --repo <owner/repo> --token-stdin < <file>`.
