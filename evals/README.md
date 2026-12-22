# The skill eval

`pnpm run eval` gives an agent five requests, worded as a user would, with the skill in `skill/` and an `artdrop` that writes to a fake GitHub. When the agent is done, code looks at what reached the Sites and prints pass or fail. The tests check the CLI; this checks whether an agent that reads the skill does the right thing with it.

```sh
pnpm run eval                                    # all cases
pnpm run eval --case checklist,change-date       # some of them
pnpm run eval --model claude-opus-5-6 --effort high
pnpm run eval --harness agy --model gemini-helium
pnpm run eval --skill ../old-checkout/skill      # another version of the skill, to compare
```

- Every case is a paid model run, so it is started by hand and is not in CI.
- The agent has this machine's shell. `artdrop` and `gh` are replaced, and get no real token; the rest is real.
- `✘` is a wrong result. `!` means the agent couldn't finish (not signed in, over a limit): it says nothing about the skill.
- One run is one sample: models vary. Read the transcript in `evals/results/` and repeat a failed case before changing the skill for it.

## Changing what runs

| To change | Do |
|---|---|
| Model or effort | `--model`, `--effort`: passed to the harness as they are |
| Provider | `--harness claude` (Anthropic) or `agy` (Google), or set the harness's own variables (for Claude Code, `ANTHROPIC_BASE_URL` and the like) |
| Harness | `--harness <name>`. A new one is an entry in `harnesses.ts`: its default model, its skills folder, its command line, and how to read its answer |
| Requests | An entry in `cases.ts`: the prompt, its files, and a check of the outcome |

`test/evals.test.ts` runs every case with scripted agents, a right and a wrong one, so a new case's check is tested without a model.
