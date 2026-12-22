# Security Policy

## Reporting a vulnerability

Report security issues in private through [GitHub private vulnerability reporting](https://github.com/gfuseau/artdrop/security/advisories/new). Do not open a public issue.

Include what happened, how to reproduce it, and your `artdrop` and Node versions. Never include a real GitHub or Cloudflare token.

One person maintains `artdrop` in spare time. Reports are handled on a best-effort basis, with no promised response or fix deadline.

## Supported versions

Only the latest release is supported. Before the first npm release, only the latest `main` branch is supported.

## Scope

Examples of vulnerabilities in `artdrop`:

- A GitHub token leaking into output, error messages, commits, logs, or a file readable by other local users.
- The Publisher writing outside the target folder or Site repository, or bypassing symlink or secret-filename refusals.
- The Starter kit's deploy workflow (`site-kit/.github/workflows/site.yml`) exposing `CLOUDFLARE_API_TOKEN` or running untrusted code during deploy.

Known behavior that is by design, not a vulnerability:

- Unlisted Links (not Private), guessable Named Links, public Site repositories, and deleted files staying in git history. See [README.md](README.md#what-to-know).
- Token file storage when no OS keyring is available. See [docs/setup.md](docs/setup.md#config-and-tokens-on-disk).
- Secret-filename refusal checks file names only (`src/core/input.ts`), not file bytes.
- Whoever can push to a Site's `main` can change what its deploy runs, and so reach its `CLOUDFLARE_API_TOKEN`. That includes anyone holding a GitHub token for that Site.
- A published Artifact's own HTML and scripts run in visitors' browsers on your Site's domain.

## If a token leaked

Revoke the token first. If it is a GitHub token, revoke the Site's Cloudflare token too, because it can be reached with it:

- **GitHub, a limited token**: delete it in GitHub under **Settings → Developer settings → Personal access tokens**, then save a new one with `artdrop setup`.
- **GitHub, `gh`'s sign-in**: revoke **GitHub CLI** in GitHub under **Settings → Applications → Authorized OAuth Apps**, then run `gh auth login`.
- **Cloudflare**: revoke or roll the token in the Cloudflare dashboard, then update the `CLOUDFLARE_API_TOKEN` secret in your Site repository.
