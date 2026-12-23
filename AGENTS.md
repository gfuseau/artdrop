# artdrop

The standalone **Publisher** CLI (and future MCP server) that writes **Artifacts** into one or more **Site** repositories over GitHub's API, deployed to Cloudflare Workers Static Assets.

All work in this repo goes through a PR, squash-merged. Review judgement calls: `CODING_STANDARDS.md`.

**Scope**: before proposing or building a feature, place it in `VISION.md` (Goals, Later, Non-goals).

## Tooling commands

| What | Run |
|---|---|
| Dependencies (once per checkout) | `pnpm install --frozen-lockfile` |
| Type check, module boundaries, tests | `pnpm run typecheck && pnpm run lint && pnpm test` |
| Try the CLI by hand, against a fake GitHub (no command: a shell with `artdrop` in it) | `pnpm run sandbox <command>` |
| Test the agent skill on a real agent, after editing `skill/` (paid model runs; options and adding a harness: `evals/README.md`) | `pnpm run eval` |
| Compile the npm package into `dist/` | `pnpm run build` |
| Check the package as users get it (packed, installed, run from `node_modules`), on the pinned Node and on Node 22 | `pnpm run build && pnpm run smoke && mise exec node@22 -- pnpm run smoke` |
| Install `artdrop` on a machine (npm, `npx`, or from this checkout) | `docs/setup.md`, 1. Install; from a checkout: `README.md` |
| Release a new version to npm | the steps at the top of `.github/workflows/release.yml` |
| Workflows, after editing `.github/workflows/` or the Starter kit's | `mise x actionlint@1.7.12 -- actionlint .github/workflows/*.yml site-kit/.github/workflows/*.yml` |
| The Starter kit's `cf`, after changing its version in `site-kit/package.json` | `cd site-kit && npm install --package-lock-only`, then the package check above |

- **Hand runs go through the sandbox.** `node src/cli.ts` and an installed `artdrop` use this machine's own Sites and tokens: a `publish` there is live.
- **Don't split `pnpm test`** to make it faster on one machine: it already runs its files in parallel. CI splits it over two.

## Agent skills

### Issue tracker

GitHub Issues on `gfuseau/artdrop`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.
