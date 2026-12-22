# The Publisher is TypeScript over GitHub's API

The Publisher is written in TypeScript, run directly by Node in development (pinned in mise, no dev build step), and writes to the Site through GitHub's API instead of a local clone: one atomic commit per change, `main` moved only if it is still where the Publisher read it. It waits on the deploy through the Actions API with a token scoped to the Site's repo. It uses Node's built-in modules first, plus focused, justified dependencies (see below and ADR 0002). Each Site declares its own facts (Link domain, Artifact folder, limits, deploy workflow) in a config file the Publisher reads, so the Publisher knows only which repo and branch it publishes to.

The original bash CLI had become brittle: undo-on-failure through traps and globals, results passed as printed text, constants scraped from source by the tests, and bash 3.2 portability. A local clone added its own machinery (sync, autostash, rebase-and-retry, working-tree rollback), and a hosted MCP server could reuse none of it, since a Cloudflare Worker can run neither git nor `gh`. TypeScript is that server's language, and the API is the one storage adapter both the CLI and the server need, so the Publisher core is written once.

## Considered options

- **Stay in bash**: rejected, the tool is not finished (MCP server, publish checks), and every addition fights the language.
- **Python (standard library only)**: rejected, it shares nothing with a TypeScript server, so a hosted Publisher would mean a second port.
- **TypeScript over a local clone**: rejected, it ports the clone machinery instead of deleting it, and the server would still need an API-based adapter.
- **Object storage (R2) instead of git**: rejected for now, git keeps history, backups and the deploy pipeline for free; large Media may move there later (VISION.md, Later).

## Consequences

Publishing needs no clone of the Site, `gh`, or `jq`. A publish is all or nothing by construction: a failed or conflicting commit leaves no trace. `list` and `get` read the Site through the API, so they never lag another machine. The tests drive the CLI against a fake GitHub API instead of a bare repo and a fake `gh`.

## The HTML parser

The publish checks (`<title>`, viewport and `og:` tags in `index.html`) have to read HTML the way a browser does: tags in any case, attributes in any order and quoting, `<title>` over several lines, entities, and tags that only look like markup inside comments, scripts or SVG. Regular expressions get those wrong in both directions: they warn about good pages and pass bad ones. Node ships no HTML parser, so **parse5** (npm, exact version in `package.json`, locked in `pnpm-lock.yaml`) is used. It implements the HTML standard's own parsing algorithm, it is the parser behind jsdom, and its only dependency is `entities`. Alternatives rejected: htmlparser2 (forgiving rather than standard, so it can disagree with what a browser shows), and a full DOM such as jsdom (far heavier than reading a few tags). It is used in one place, `src/core/html.ts`; `artifactTitle` and the checks read through it.

Dev dependencies `typescript` and `@types/node` run the type check (`pnpm run typecheck`) and are never loaded at runtime (additional packaging and CLI dependencies are recorded in ADR 0002).
