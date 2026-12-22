---
name: artdrop
description: Publishes web pages to the user's own Site and returns a Link, with the artdrop CLI. Use when the user names artdrop, or asks to publish, update, copy, delete or find a page on their own Site or domain. A plain "artifact" means the harness's own artifacts, not this.
---

# artdrop

`artdrop` publishes an **Artifact** (a self-contained web page: one HTML file, or a folder) to a **Site** the user owns, and gives back its **Link**. A Site is a GitHub repository that deploys itself to the web; the CLI commits to it through GitHub's API, so it runs from any folder and needs no clone.

An Artifact is **Unlisted**: anyone holding the Link can open it, and nobody can discover it as long as the Site's repository is private.

Publish, update and delete only when the user asks: each one goes live for everyone holding the Link.

## Commands

| Goal | Command |
|---|---|
| **Publish**, random Link (default) | `artdrop publish <file\|dir>` |
| **Publish** a page from stdin | `artdrop publish -` |
| **Publish**, **Named** Link | `artdrop publish <file\|dir\|-> <name>` |
| Update: replace everything at the same Link | `artdrop update <slug> <file\|dir>` |
| **Get** a copy of the files, to edit | `artdrop get <slug> <dir>` |
| **Delete**: the Link stops working, the files stay in git history | `artdrop delete <slug>` |
| Find | `artdrop list <words>` |
| Check the Sites, their tokens and permissions | `artdrop status` |

`<slug>` is the Link's last path segment: `k3m9x2vp` in `https://…/k3m9x2vp/`.

### What you publish

- A single file, or stdin, becomes the Artifact's `index.html`. A folder needs a top-level `index.html`, and **every** file in it is published, hidden ones included: give it a folder that holds only the page and its Media.
- A file named like a secret (`.env`, `.npmrc`, `credentials*`, private keys such as `id_rsa`, `*.pem`, `*.key`) is refused, because what is published stays in git history even after a delete. Take it out of the folder rather than renaming it, and tell the user; if it holds no secret, ask how they want it published. Only names are checked, so look for secrets inside the files yourself.
- Symlinks inside a folder are refused, and so is a file over the Site's size limit.
- For a page you generate, stdin saves a temporary file. Quote the heredoc's delimiter, so the shell leaves `$` and backticks alone:

  ```sh
  artdrop publish - <<'HTML'
  <!doctype html>
  …
  HTML
  ```

  Only `publish` reads stdin; `update` needs a path.

### Which Link

Leave the Link random. Pass a name only when the user wants a readable Link (to share widely, or to print as a QR code), and tell them it can be guessed. A name is lowercase letters, digits and single hyphens. A name already taken is refused: change that Artifact with `update`, or pick another name.

### Changing an Artifact

`get` it into a new or empty folder, edit, then `update` with that whole folder: `update` removes every file you leave out. If the content is identical, `update` says `nothing changed` and deploys nothing.

If someone changed the same Artifact while your `update` or `delete` ran, it fails with a conflict and commits nothing: `get` it again into another folder and redo the edit.

### Finding an Artifact

`list <words>` shows the Artifacts whose slug and title contain every word, newest change first, as `slug · title · date` (in UTC; `--json` gives the time too). It stops at 20; `--all` shows the rest. Finding none still exits 0.

It prints slugs, not Links. Every Link of a Site is `https://<host>/<slug>/` with the same host: take the host from another Link of that Site, or from `linkBase` in `site.config.json` in its repository, which `artdrop status` names. Check that Link opens before you give it.

## Which Site

A command targets the Site in `--site <name>`, else the one in the `ARTDROP_SITE` environment variable, else the user's default. Leave it to the default unless the user names a Site, and pass the same `--site` to every later command on that Artifact: `no Artifact '<slug>'` can mean it is on another Site. `artdrop status` lists the Sites by name.

A Site in a **public** repository works, but anyone can find its Links on GitHub; `status` says so. Tell the user before publishing anything sensitive there.

## Pages you write

Read [authoring.md](authoring.md) before writing or editing a page: what makes it good on a phone and as a Link preview, and what `publish` and `update` warn about. Write `{{ARTIFACT_LINK}}` in `index.html` wherever the page needs its own Link, and the CLI fills it in.

Read [media.md](media.md) too before adding photos, scans or PDF pages: private details must go before they are published, since deleting doesn't remove them from git history.

## Running and reporting

- `publish`, `update` and `delete` wait until the change is live: usually minutes, but up to about 45 when deploys queue. Run them with a long timeout or in the background.
- On success (exit 0) the last line on stdout is the Link: report it exactly as printed. After `delete`, say that Link no longer works. After `get` the last line is the folder on disk.
- Lines on stderr starting `artdrop: warning:` are about the page, which was published anyway. Fix them with an `update`.
- Exit 2: nothing was attempted (wrong arguments, or no such Site). Exit 1: it failed. Either way, relay the message, which says what happened and what to do.
- **Not confirmed live**, or the command was cut off: the change may already be committed, so don't run it again (`publish` would make a second Artifact). For a message, follow its instructions and give the user the Link and the run's URL from it, as not confirmed. After a cut-off, look with `artdrop list <words>` first.

### `--json`

With `--json`, stdout is one JSON object. Use it when a program reads the result.

| Command | Fields |
|---|---|
| `publish` | `site`, `slug`, `link`, `warnings` |
| `update` | the same, and `changed` |
| `get` | `site`, `slug`, `dir` |
| `delete` | `site`, `slug`, `link` |
| `list` | `site`, `total`, `rows` (`slug`, `title`, `updated`) |
| `status` | `ok`, `sites`, `warnings` |

Exit codes stay the same. A command that fails leaves stdout empty and explains on stderr; only `status` still prints its object, with `ok: false`.

## Setting up

Needed once per machine, when a command says `no Site configured` or `no GitHub token`. If `artdrop` itself is not found, ask the user to install it with `npm install -g artdrop` (Node 22 or later).

The user needs a Site repository (artdrop doesn't create one) and a fine-grained GitHub token for it, with Contents: Read and write and Actions: Read-only. Ask them to run this in their own terminal; it asks for everything and hides the token:

```sh
artdrop setup
```

Keep the token out of the conversation: don't ask for it or look for one. If the user already has it in a file or a secret manager, pipe it in without printing it. No command takes a token as an option.

```sh
artdrop setup --site <name> --repo <owner/repo> --token-stdin < <token-file>
```

- `<name>` is what `--site` will take, in the same format as a Named Link. The first Site becomes the default; `--default` makes a later one the default.
- `--branch <branch>` if the Site doesn't deploy from `main`; `--shared-token` to use one token for every Site.
- Running it again for the same name changes that Site or its token.

`setup` ends with the checks of `artdrop status`: a permission problem names the one that is missing. An invalid or expired token needs a new one, saved with `setup`.
