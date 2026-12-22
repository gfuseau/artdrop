# Coding standards

Judgement calls for the reviewer: rules no check can decide. Mechanical rules live in checks instead: module boundaries in `pnpm run lint` (`scripts/check-boundaries.ts`). The why behind these rules is in `VISION.md`, ADR 0001 and ADR 0002.

## One home per rule

Each rule or fact is written in one place, its home, and everything else points there.

- **Site facts** live in the target Site's `site.config.json`. Code reads them through the API.
- **Docs and the skill** name a rule's home ("the lookup order is `foundToken` in `src/config.ts`") instead of restating its values. One exception: a value an agent needs in order to act, such as the Named Link format in the skill, may be stated once in the skill.
- **Tests** hold their own expected values (`3`, `SLUG_REGEX`), written out instead of imported, so a changed constant fails them. When a test helper deliberately mirrors a core shape as an independent oracle, a one-line comment says so.
- **Code**: a shape repeated across files (commit message format, past-tense verbs, a folder walk) gets one exported home and is called from every site.

## The Publisher core speaks for any front door

The core (`src/core/`) will also serve an MCP server, so what it says must make sense there.

- Messages and failures carry facts: the Link, the run, the reason. The CLI renders the advice that names a command (`list`, `gh run rerun`).
- A failure kind names what happened. A new kind of problem (config, filesystem) gets its own kind instead of borrowing one with a different meaning.
- Test-only hooks stay minimal and explicit: polling budgets, forced slugs, `TMPDIR`, the stand-in for the OS keyring, and get's forced filesystem failure.

## Tests read as behaviour

A test name is a sentence about what a user sees ("publish: a taken name is refused, says to use update, and the Artifact is untouched"). It never describes history ("no Scope step"), and it survives a rewrite of the internals.

## Words

Use `GLOSSARY.md`'s terms, capitalised as it writes them, in code, messages, tests and docs: **Site**, **Artifact**, **Link**, **Named Link**, **Reserved name**, **Media**. A word the glossary lists as one to avoid is a finding.

## Dependencies

Node's built-ins first. Every other package, dev-only ones included, has its reason written in ADR 0001 or ADR 0002.
