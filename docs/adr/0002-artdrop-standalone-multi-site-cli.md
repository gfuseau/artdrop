# `artdrop` is a standalone multi-Site npm CLI

`artdrop` is a standalone repository and npm package for the **Publisher**, completely separate from any **Site** repository; the package carries the Starter kit (`site-kit/`) that `artdrop new-site` writes for a new private or public Site (on a custom domain or free `workers.dev`). One `artdrop` install manages multiple named Sites (with one default and `--site <name>`), remains strictly GitHub-API-only (no Cloudflare credentials on publishing machines), and stores an atomic `artifacts.json` manifest at the root of each Site repo (outside `site/`, so never deployed) so `list` is a single REST call without GraphQL or a 100-commit history cliff.

To ship on npm and work with `npx` (Node refuses `.ts` execution inside `node_modules/`), `artdrop` compiles `src/cli.ts` into `dist/cli.js` with `tsdown` on publish while keeping local development and tests build-free on Node `>=22`. Alongside `parse5` (ADR 0001), `artdrop` adopts two focused runtime dependencies so setup and auth do not reinvent the wheel: `@napi-rs/keyring` (OS keychain with automatic mode-`0600` file fallback on headless Linux) and `@clack/prompts` (interactive `artdrop setup`). The Publisher config is a small JSON file read and written with Node's built-ins. For single-publish random-Link link previews, `artdrop` substitutes an explicit `{{ARTIFACT_LINK}}` placeholder in `index.html` right before commit and checks rather than silently rewriting HTML.

The Starter kit has one dependency of its own, installed only in the Site's deploy workflow: `cf`, Cloudflare's CLI, which uploads the static files. It is preferred to calling the upload API by hand, and to Wrangler, whose place it takes. Its version is exact and its lockfile comes with the kit, because the step that runs it holds the Cloudflare token.

## Considered options

- **Co-locate Publisher and Site in one repo**: rejected — publishing machines would need access to a single Site repo (or clones exposing every Unlisted Link on disk), tooling commits would crowd Artifact history, and the CLI could not be distributed independently.
- **Direct Cloudflare R2 storage (like `page-drop`)**: rejected — requires R2 billing setup, loses free git history, sacrifices atomic compare-and-swap writes on the R2 management API, and limits Artifacts to single files instead of Media folders. GitHub + Cloudflare Workers Static Assets gives free unlimited static asset requests, multi-file Artifacts, full git history, and optional `$0` `workers.dev` domains.
- **Two-step GraphQL for `list`**: rejected — would require a GraphQL client and dynamic aliased queries solely for `list`, still download every `index.html`, and still lose `updated` dates beyond 100 commits. Since `site/` is only edited through the Publisher, an atomic root-level `artifacts.json` avoids GraphQL altogether.
- **Zero-emit TypeScript everywhere**: rejected — incompatible with `npx` and `npm install -g` due to Node's `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`.
- **`conf` for the Publisher config**: adopted at first, then dropped. `artdrop` already chose the folder and checked the contents itself, so `conf` only read and wrote one JSON file, yet loading it was over a fifth of every command's start-up, and it created the config folder even for a command that only reads.
- **Automatic `<meta property="og:...">` HTML rewriting**: rejected — silently changes author bytes; explicit `{{ARTIFACT_LINK}}` substitution achieves single-publish random Links with zero surprise when unused.

- **A template repository for new Sites (`artdrop-site-template`)**: planned at first, then dropped before it was filled. It is a second public repo to keep in step with each release, and the first deploy of a repo made from it fails, since it has no secrets yet. In the package, the kit always matches the Publisher, and the tests publish to what it writes. The cost: a new Site needs `git`, not only a browser.
- **`artdrop setup` writing the kit through GitHub's API**: rejected — the token kept on every publishing machine would need permission to edit workflows.

## Consequences

- A Site's Starter kit is a copy, never updated by `artdrop`. So the Publisher keeps working with the `site.config.json` of older Sites, or its release notes say what to change.
- Each **Site** repo owns its Cloudflare secrets, fine-grained tokens, Artifact history, deploy workflow, and `site.config.json`; `artdrop` owns the Publisher CLI, generic docs (`VISION.md`, `GLOSSARY.md`, `CODING_STANDARDS.md`), ADRs, and bundled `skill/` installed via `artdrop skill install`.
- `github.ts` and `fake-github.ts` speak REST only (no GraphQL). Sites without a manifest can seed `artifacts.json` once.
- A Site repo may be toggled public or private by its owner; **Unlisted** holds only while the Site repo is private, and `artdrop status` surfaces repo visibility during setup/checks.
