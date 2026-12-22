# Vision

## North star

A personal, self-hosted publishing pipeline: **`artdrop`** turns an HTML file or folder into a permanent, **Unlisted** **Link** on your own **Site**, for you and your agents. Owned end to end: your own GitHub repo, Cloudflare Workers Static Assets (custom domain or `$0` `workers.dev`), no third-party Artifact host, and no R2 billing required.

The **Publisher** (`artdrop`) and each **Site** live in separate repos (ADR 0002). The Publisher (a CLI now, an MCP server later) writes Artifacts into one or more configured Sites over GitHub's API; neither depends on the other's insides, and each Site declares its own facts (domain, limits, Reserved names, deploy workflow) in `site.config.json` for the Publisher to read.

## Goals

What this project is for. A feature earns its place by serving one of these.

- **Focused commands.** `publish`, `update`, `get`, `delete`, `list`, plus machine/agent onboarding (`new-site`, `setup`, `status`, `skill install`), and nothing beyond them.
- **Multi-Site, dead-simple auth.** Authenticate once; manage one or more named Sites (mixing private and public Site repos, each with its own domain/Worker) via a default Site and `--site <name>`.
- **Reliable.** All or nothing: a change that fails leaves nothing half done. Done means live: a Link is reported only once it is served.
- **Any agent can publish.** With a shell, through the `artdrop` CLI (`npx` / `npm install -g`); one Publisher core behind every front door.
- **Lean.** Node built-ins plus focused, justified dependencies (ADR 0001, ADR 0002). Build-free local dev and tests; compiled `dist/` only for npm packaging. GitHub is the storage and history; Cloudflare serves static files.
- **Unlisted by default.** A random, unguessable Link, or a **Named** one by choice. Never indexed; link previews allowed. (True Unlisted requires a private Site repo; users may still toggle a Site repo public deliberately.)
- **Pages that work by default.** Agents get a short guide to what a page needs at its Link (paths, link previews, readable on a phone) and mechanical checks at publish time, plus single-publish link previews and secret-filename guardrails.

## Later

Goals we expect to want, not yet. Each waits for a real need, then gets its own decision.

- **An MCP server** for agents without a shell, with the guide served from the Site and duplicate-safe retries.
- **Basic analytics** per Artifact (Cloudflare Web Analytics, PostHog or similar).
- **Large Media** (video, audio) served from object storage instead of git.
- **Private** Artifacts, reachable only after login.

## Non-goals

Out of scope. Bringing one in means changing this file first, on purpose.

- Visual design: how a page looks comes from the user, or else from the design guidance of the agent's own harness. artdrop ships no style guide, themes or templates.
- Comments, review modes, collaboration.
- Chat or an embedded assistant.
- Multiple users, accounts or roles.
- An in-browser editor.
- A search or browse interface.
- Versions as a feature (restore, diff, version links): update replaces; git history is the safety net.

## Using this file

Before proposing or building something, place it: a Goal (go), Later (only once the need is real), or a Non-goal (stop, or reopen this file deliberately).
