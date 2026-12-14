# Project notes

## Test conventions (.NET)
- Test methods are named `Given<State>_When<Action>_Then<Outcome>`.
- Test helper methods start with `Given`, `When` or `Then` and never end in `Async`; tests read as BDD specifications.
- The `SqliteConnection` and `DbContext` are created in `IAsyncLifetime.InitializeAsync` and disposed in `DisposeAsync`, never inside a test method.
- Seed children through the parent's navigation collection. Seed with a separate short-lived context so the context under test tracks nothing until the test loads entities.
- EF queries follow the `ef-linq` skill; tests follow the `unit-testing` skill. The skills are the source of truth, and `unit-testing/PROGRESS.md` and `PROGRESS.md` hold the evidence for each rule.

## Commands
- .NET tests: `dotnet test dotnet/EfFixtures.Tests`
- Build the eval runner (needed before the reference tests): `npm run build:runner`; build the API conformance CLI (api cases and their reference tests): `npm run build:api`
- TypeScript tests: `npm test`
- ef-linq evals use `eval.config.json`; unit-testing evals use `unit-testing/eval.config.json`. Pass it with `--config`.
- Helper scripts: `scripts/check-skill-sync.mjs`, `scripts/rerun-rule.sh`, `scripts/compare-rule.mjs`, `scripts/ablation-compiled.mjs` (usage in `docs/HANDOFF.md`). Edit files with the edit and write tools, not with scripts.
- `node dist/src/cli.js <baseline|run|analyze|trigger|change>` after `npx tsc`. `run` accepts `--models`, `--lines`, `--trials`, `--concurrency`. `trigger` accepts `--split tune|holdout` and `--variants`.

## Evaluation process rules
- One iteration is one commit, one `logs/` entry and one narrative section in `PROGRESS.md`.
- Never delete runs or logs. Move discarded runs to `runs/discarded/` and keep the log line with `"discarded": true` and a reason.
- The held-out trigger set is run once per description. Spec changes made after seeing results are recorded as such.
- The unit of measurement is the whole check set, not one check per skill line: lines overlap, so a line's value depends on the other lines (A25: `unique-id-insert-first` repeats what `internal-int-key` teaches; `etag-concurrency-token` and `server-owned-not-hashed` cover each other). Prefer unleaked level 1 and 2 prompts; targeted prompts state the behaviour and leak the mechanism.
- A skill line is added only when a check shows significant failure on at least one model without it (one-sided binomial against a 0.05 noise ceiling; 3 or more failures in 14), and is kept if removing it costs a significant pass rate on the checks it owns or on others (Fisher exact, p < 0.05, delta >= 0.3), among the other lines.
- Ablation is a redundancy probe. A line that reads redundant when removed alone is demoted only after it is also removed together with the lines it overlaps (`run --omit-group a,b,c`) and the group still passes on every model; a single-line leave-one-out is not enough. Regrade stored completions on all checks (`scripts/regrade-all.mjs`, no model calls) before generating new ones.
- Checks that models already pass stay regression monitors, not skill lines. A demoted line keeps its entry in `lines.json` with `"monitor": true` and is listed in `monitorLines` of the home's `eval.config.json`.
- Before a model run, state the call count and the estimated share of the monthly allowance (about 1.5 to 2% per 100 calls) and wait for the owner's go. Use the completion cache; do not re-run an unchanged system prompt.
- The model owns its `using` lines. Report pass counts among trials that compiled next to the raw counts; a compile failure is not evidence about a rule. An analysis chosen after seeing results is recorded as post-hoc.
