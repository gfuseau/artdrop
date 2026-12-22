# Contributing

One person maintains `artdrop` in spare time. Bug reports, fixes, documentation corrections, and reports from macOS and Windows are welcome (only Linux is tested).

For security issues, see [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Features

Open an issue before building a feature, and place it in [VISION.md](VISION.md) (Goals, Later, or Non-goals). Non-goals will be declined.

## Setup

Install Node 22 or later and pnpm (`mise trust && mise install` installs the versions pinned in `mise.toml`), then run:

```sh
pnpm install --frozen-lockfile
```

To try the CLI by hand, use `pnpm run sandbox` (an in-memory fake GitHub). Do not run `node src/cli.ts` or an installed `artdrop` during development: they use your real configured Sites and tokens, so a `publish` is live.

## Checks before a PR

Run the checks from [AGENTS.md](AGENTS.md) and CI:

```sh
pnpm run typecheck && pnpm run lint && pnpm test
pnpm run build && pnpm run smoke && mise exec node@22 -- pnpm run smoke
```

Without `mise`, run `pnpm run build && pnpm run smoke` on your Node 22+ install. See [README.md](README.md#development) and [AGENTS.md](AGENTS.md) for extra checks (such as workflow files and `site-kit/package.json`).

The agent skill eval (`pnpm run eval`, see [evals/README.md](evals/README.md)) makes paid model runs. Contributors are not expected to run it; mention it in your PR if `skill/` changed.

## Pull requests

- Keep PRs small and focused on one topic. All PRs are squash-merged.
- Follow [CODING_STANDARDS.md](CODING_STANDARDS.md) and use the terms in [GLOSSARY.md](GLOSSARY.md).
- AI-assisted contributions are fine if you understand the changes and tested them yourself.

## License

By contributing, you agree that your contributions are licensed under the MIT license ([LICENSE](LICENSE)). No CLA is required.
