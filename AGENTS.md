# artdrop

The standalone **Publisher** CLI (and future MCP server) that writes **Artifacts** into one or more **Site** repositories over GitHub's API, deployed to Cloudflare Workers Static Assets.

All work in this repo goes through a PR with a merge commit. Review judgement calls: `CODING_STANDARDS.md`.

**Scope**: before proposing or building a feature, place it in `VISION.md` (Goals, Later, Non-goals).

## Tooling commands

| What | Run |
|---|---|
| Dependencies (once per checkout) | `pnpm install --frozen-lockfile` |
| Type check, module boundaries, tests | `pnpm run typecheck && pnpm run lint && pnpm test` |
| Set up a Site and its token on a machine (`artdrop setup`) | `node src/cli.ts setup` |
| Check a machine's Sites and tokens, publishing nothing (`artdrop status`) | `node src/cli.ts status` |
| Compile the npm package into `dist/` | `pnpm run build` |
| Check the package as users get it (packed, installed, run from `node_modules`), on the pinned Node and on Node 22 | `pnpm run build && pnpm run smoke && mise exec node@22 -- pnpm run smoke` |
| Install `artdrop` on a machine (npm, `npx`, or from this checkout) | `README.md`, Install |
| Workflows, after editing `.github/workflows/` | `mise x actionlint@1.7.12 -- actionlint` |

## Agent skills

### Issue tracker

GitHub Issues on `gfuseau/artdrop`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
