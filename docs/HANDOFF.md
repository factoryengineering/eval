# Handoff: state of the skill evaluation project (2026-12-08)

## State

- Everything is committed (last commit `c8f30f9`), the working tree is clean and no evaluation process is running. `npm test` passes (92 tests); the dotnet suites were last run in Iteration A14 (`ApiConformance.Tests` 479 passed, 3 soak tests skipped).
- Four skills under `.devin/skills/`, each with a home that holds cases, references, logs and `PROGRESS.md`:

| Skill | Shipped hash | Evidence |
| --- | --- | --- |
| `ef-linq` | `4d208742187e` | `PROGRESS.md` (Iterations 17 to 22), `logs/`, `runs/` |
| `unit-testing` | `da0be2a4d0a1` | `unit-testing/PROGRESS.md` |
| `idempotent-writes` | `b3625cc782bf` | `idempotent-writes/PROGRESS.md` (A12 to A22), `docs/ablation-idempotent-writes*.json` |
| `api-design` | `0c62101fa25f` | `api-design/PROGRESS.md` (A12 to A22), `docs/ablation-api-design*.json` |

- The report is `docs/skill-progression.html`. It is generated: `node docs/build-report.mjs` reads `docs/report-template.html` (the prose), `docs/report-data.json` (the recorded `ef-linq` and `unit-testing` counts), the `docs/ablation-*.json` aggregates and the trigger run files. Edit the template, not the HTML.

## Results in one paragraph

Rule-by-rule ablations (one rule removed, 4 or 5 models): `ef-linq` 26 of 40 cells significant, `unit-testing` 11 of 20, `idempotent-writes` 26 of 40, `api-design` 5 of 24. Four rules fail the keep criterion: `unique-id-insert-first`, `etag-on-reads`, `contract-without-entities`, `request-bodies-required`. `etag-canonical-hash` failed (0 of 84) until it was reworded and then given a copy-ready helper (67 of 84); `missing-if-match-428` went from 12 to 24 of 84 with a copy-ready filter. Full-spec (level 3) pass rates with the skills stay low (sonnet is the only model above one half; luna is near zero). Details and caveats are in the report and in the `PROGRESS.md` files.

## Next actions, in order

1. **Fix the helper example in `etag-canonical-hash`.** It shows a literal `("parentId", parentId)` and models copy that name where the representation uses another one (`blogId`, `warehouseId`). Use a placeholder for the parent property name, log the change (`node dist/src/cli.js change --config idempotent-writes/eval.config.json "<note>"`), re-run the rule alone and compare with 67 of 84 (command below).
2. **Done (A24, 2026-12-10): the four failing rules were decided.** `etag-on-reads` and `request-bodies-required` are now monitors (no bullet in `api-design`'s `SKILL.md`, `"monitor": true` in `lines.json`, `monitorLines` in its `eval.config.json`); `unique-id-insert-first` is kept and re-measured; `contract-without-entities` is kept with more trials. See `api-design/PROGRESS.md` A24. Action 1 was done in A23 (`idempotent-writes/PROGRESS.md`; hash `fbed4b93db7b`). Scripts in `scripts/` (`rerun-rule.sh`, `compare-rule.mjs`, `check-skill-sync.mjs`, `ablation-compiled.mjs`) support these steps; report pass counts among compiled trials next to the raw ones.
3. **Re-run the other rules on the current text** (now `idempotent-writes` `fbed4b93db7b`, `api-design` `8deb77f6b384`), with extra trials for `contract-without-entities` and the compile split for every rule. The `idempotent-writes` ablation (A20) was measured on hash `abc4b2bf86cb` and `api-design` on `e09823ded877`; only the rules reworded since were re-run. A full re-run on the final texts is the clean way to report.
4. **`api-design` description:** it does not mention cancellation tokens although a rule covers them (missed in 45 of 50 held-out trials). A new description needs a tune run and a new held-out set; the current held-out set is spent.
5. **Luna's compile errors** (missing `using` lines, invented APIs): the discussed options are a usings and known-good-API cheat sheet in the skill (cheap), one repair turn fed with compiler errors (a separate metric), or agent mode with a check script (larger study).
6. **Not measured at all:** the two API skills loaded together, runs on a real repository or in an agent loop, exact token cost per rule, and `swe-2-flash` on the API skills (it does not finish within the 300 s limit on those prompts, so it is excluded).

## Commands

```sh
npm run build:runner && npm run build:api && npx tsc          # before any run
M=haiku-5.5,sonnet-5.5,gpt-6-luna,swe-2
# one rule + guards, fresh (no --resume), completions cached, 4 sessions
node dist/src/cli.js run --config idempotent-writes/eval.config.json --models $M \
  --lines etag-canonical-hash --guards --trials 7 \
  --cache idempotent-writes/runs/completions-ablation.jsonl --retry-errors --concurrency 4
# aggregate (run files and journals are pooled, duplicates counted once)
node docs/aggregate-ablation.mjs idempotent-writes/evals/lines.json docs/ablation-<name>.json \
  --baseline idempotent-writes/runs/baseline-2026-11-19T13-43-43-321Z.json <run.json>...
node docs/build-report.mjs                                      # regenerate the report
```

`docs/complete-ablation.sh` finishes an interrupted full ablation, but it only counts run files whose skill hash equals the current `SKILL.md`; it will not count the earlier `abc4b2bf86cb` runs, so extend it before reusing it after the text changes.

## Things to know

- Completion cache keys include the system prompt, so a changed rule never reuses stale completions; the without arm of an unchanged rule is replayed from the cache.
- `--resume` matches trials by model, line, variant, case and trial index only, not by skill text: use it only for an interrupted run of the same text.
- Every graded trial is journaled to `<home>/runs/*.trials.jsonl` as it is graded; a provider failure is an excluded trial. Keep total concurrency to about 8 sessions; many parallel sessions caused mass failures (all of luna's first 406 calls).
- A skill bullet may carry an indented code block (two spaces, no blank lines inside); the sidecar `evals/skill-lines.json` holds the block with the indent removed.
- `logs/` is gitignored: add log files with `git add -f`.
- Process rules are in `AGENTS.md`: one iteration is one commit, one log entry and one `PROGRESS.md` section; never delete runs or logs; record spec changes made after seeing results.
- The user asked that files be changed with the edit and write tools, not with Python scripts.
- The `ef-linq` and `unit-testing` cell counts in `docs/report-data.json` are typed from their `PROGRESS.md` tables, not computed from run files.
