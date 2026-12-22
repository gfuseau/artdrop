# artdrop

The standalone **Publisher** CLI (and future MCP server) that writes **Artifacts** into one or more **Site** repositories over GitHub's API, deployed to Cloudflare Workers Static Assets.

All work in this repo goes through a PR with a merge commit. Review judgement calls: `CODING_STANDARDS.md`.

**Scope**: before proposing or building a feature, place it in `VISION.md` (Goals, Later, Non-goals).

## Tooling commands

| What | Run |
|---|---|
| Dependencies (once per checkout) | `pnpm install --frozen-lockfile` |
| Type check, module boundaries, tests | `pnpm run typecheck && pnpm run lint && pnpm test` |
| Prove a machine's token, publishing nothing | `pnpm run check-token` |
| Workflows, after editing `.github/workflows/` | `mise exec -- actionlint` |

## Agent skills

### Issue tracker

GitHub Issues on `gfuseau/artdrop`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
