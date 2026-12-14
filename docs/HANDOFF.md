# Handoff: state of the skill evaluation project (2026-12-10)

## State

- Everything is committed (last commit `2976cd0`), the working tree is clean and no evaluation process is running. `npm test` passes (92 tests); the dotnet suites were last run in Iteration A14 (`ApiConformance.Tests` 479 passed, 3 soak tests skipped).
- Four skills under `.devin/skills/`, each with a home that holds cases, references, logs and `PROGRESS.md`:

| Skill | Shipped hash | Evidence |
| --- | --- | --- |
| `ef-linq` | `4d208742187e` | `PROGRESS.md` (Iterations 17 to 22), `logs/`, `runs/` |
| `unit-testing` | `da0be2a4d0a1` | `unit-testing/PROGRESS.md` |
| `idempotent-writes` | `6837f199c62e` (was `fbed4b93db7b` before A25; `unique-id-insert-first` dropped and demoted to a monitor) | `idempotent-writes/PROGRESS.md` (A12 to A23), `docs/ablation-idempotent-writes*.json` |
| `api-design` | `8deb77f6b384` | `api-design/PROGRESS.md` (A12 to A24), `docs/ablation-api-design*.json` |

- The report is `docs/skill-progression.html`. It is generated: `node docs/build-report.mjs` reads `docs/report-template.html` (the prose), `docs/report-data.json` (the recorded `ef-linq` and `unit-testing` counts), the `docs/ablation-*.json` aggregates and the trigger run files. Edit the template, not the HTML.

## Results in one paragraph

Rule-by-rule ablations (one rule removed, 4 or 5 models): `ef-linq` 26 of 40 cells significant, `unit-testing` 11 of 20, `idempotent-writes` 26 of 40, `api-design` 5 of 24. Four rules failed the keep criterion on raw counts; re-read among compiled trials (post-hoc, A24) `unique-id-insert-first` is kept, `contract-without-entities` is kept pending more trials, and `etag-on-reads` and `request-bodies-required` are now monitors without a skill line. `etag-canonical-hash` failed (0 of 84) until it was reworded and then given a copy-ready helper (67 of 84); `missing-if-match-428` went from 12 to 24 of 84 with a copy-ready filter. In A23 the helper call in `etag-canonical-hash` got placeholders for the property names: 67 to 70 of 84 raw, 67 of 78 to 70 of 72 among compiled trials (parent-name failures 10 to 2, p 0.016). The ablation aggregates (`docs/ablation-*.json`) and the report still show the pre-A23 and pre-A24 numbers. Full-spec (level 3) pass rates with the skills stay low (sonnet is the only model above one half; luna is near zero). Details and caveats are in the report and in the `PROGRESS.md` files.

## Update 2026-12-14 (A25): what changed and what to do next

- **Budget:** about 600 generated calls used about 10% of the monthly allowance (roughly 1.5 to 2% per 100 calls). The full re-run in action 3 below (about 2,300 calls) is therefore dropped; do not start it. State the call count and the allowance estimate before any run and wait for the owner's go.
- **Assumption retired:** one check per skill line does not hold. Lines overlap (`internal-int-key` already teaches the unique index that `unique-id-insert-first` repeats; `etag-concurrency-token` and `server-owned-not-hashed` cover each other), so a line's own leave-one-out can read "redundant" when the group is load-bearing. The proposed design is a fixed check set on unleaked prompts, the skill built up or pruned against the whole set, and ablation as a redundancy probe (single and group removals). `AGENTS.md` was amended with the new rules in A25.
- **Done in A25 (all measurements on `fbed4b93db7b` and `8deb77f6b384`):** `contract-without-entities` kept (swe-2 0.52 to 0.83 raw, p < 0.001; luna significant on compiled trials, delta 0.19); `unique-id-insert-first` redundant on haiku, sonnet and swe-2 alone and in a group with its two neighbours (37/37); `etag-concurrency-token` and `server-owned-not-hashed` are not jointly redundant (haiku and swe-2 lose; sonnet does not). All-check regrades of every stored completion are in `docs/regrade/` (no model calls). Details: `idempotent-writes/PROGRESS.md` A25 and `api-design/PROGRESS.md` A25.
- **Decided (owner, 2026-12-14):** `unique-id-insert-first` is dropped and demoted to a monitor (hash `6837f199c62e`); `etag-concurrency-token` and `server-owned-not-hashed` are kept; `AGENTS.md` is amended with the whole-check-set and redundancy-probe rules. The guards on the new text have not been re-run (about 84 calls); do that when budget allows.
- **Cheap next steps, in order of cost:** (1) re-run the `idempotent-writes` guards on `6837f199c62e` (about 84 calls); (2) optionally isolate the pair `etag-concurrency-token` plus `server-owned-not-hashed` with `--omit-group` on haiku and swe-2 (about 60 calls, about 1%); (3) the same group method on `api-design` is not worth running yet, its monitors are already demoted; (4) combined measurement of the two skills (the regrades show they do not overlap) needs new calls and is deferred.
- **New tools:** `run --omit-group a,b,c` (one without arm per case targeting a group line, no guards); `scripts/regrade-all.mjs <home> <out.jsonl> <journals>` regrades stored completions on every non-advisory check (about 4 trials per second, no model calls); `scripts/analyze-regrade.mjs <lines.json> <regrade.jsonl>` prints validation, per-line leave-one-out, collateral failures and gaps; `scripts/rerun-reduced.sh` is the two-rule re-run used in A25. The two analysis scripts' outputs are not part of the report yet.
- **Caveats:** the regrade pools models in some columns and mixes the A20, A22 and A24 texts; the A20 journals hold almost no swe-2 trials for `etag-concurrency-token` and `server-owned-not-hashed`, so swe-2 has no full-skill anchor for them; the aggregates `docs/ablation-*.json` and the report still show the A22 numbers.

## Next actions, in order (written before A25; action 3 is superseded by the budget note above)

1. **Done (A23, 2026-12-10): the helper example in `etag-canonical-hash` now uses placeholders** (`<parent property>`, `<field>`) instead of the literal `("parentId", parentId)`. Result and caveats are in `idempotent-writes/PROGRESS.md` A23.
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

Scripts in `scripts/` (all need `npx tsc` first):

```sh
node scripts/check-skill-sync.mjs <skill>             # SKILL.md and evals/skill-lines.json agree; prints the shipped hash (not for ef-linq, whose sidecar lives elsewhere)
scripts/rerun-rule.sh <skill> <rule-id> [trials]      # build, sync check, fresh run of one rule plus guards, prints the files written (env MODELS, CONCURRENCY)
node scripts/compare-rule.mjs <rule> --from <files> --to <files> [--variant with|without] [--show-failures n]   # raw and compiled-only counts, guards, top failure reasons; "(guard)" works as a rule
node scripts/ablation-compiled.mjs docs/ablation-<name>.json <rule-id>...   # an ablation re-read among compiled trials, one-sided Fisher per model
```

Guards only on a new text: `run --config <home>/eval.config.json --models $M --lines none --guards --trials 7 --cache <home>/runs/completions-ablation.jsonl --retry-errors --concurrency 4`. A guards-only run of 84 trials takes about 40 minutes on `api-design`.

`docs/complete-ablation.sh` finishes an interrupted full ablation, but it only counts run files whose skill hash equals the current `SKILL.md`; it will not count the earlier `abc4b2bf86cb` runs, so extend it before reusing it after the text changes.

## Things to know

- Completion cache keys include the system prompt, so a changed rule never reuses stale completions; the without arm of an unchanged rule is replayed from the cache.
- `--resume` matches trials by model, line, variant, case and trial index only, not by skill text: use it only for an interrupted run of the same text.
- Every graded trial is journaled to `<home>/runs/*.trials.jsonl` as it is graded; a provider failure is an excluded trial. Keep total concurrency to about 8 sessions; many parallel sessions caused mass failures (all of luna's first 406 calls).
- A skill bullet may carry an indented code block (two spaces, no blank lines inside); the sidecar `evals/skill-lines.json` holds the block with the indent removed.
- `logs/` is gitignored: add log files with `git add -f`.
- Process rules are in `AGENTS.md`: one iteration is one commit, one log entry and one `PROGRESS.md` section; never delete runs or logs; record spec changes made after seeing results.
- The user asked that files be changed with the edit and write tools, not with Python (or other) scripts.
- Compile failures: the model owns its `using` lines. Report pass counts among compiled trials next to the raw ones (`compare-rule.mjs` does); a compile failure says nothing about whether a rule was followed. Compile failures are the main reason full-spec rates stay low (haiku and luna).
- Monitors: a line with `"monitor": true` in `lines.json` and listed in `monitorLines` of the home's `eval.config.json` has no bullet in `SKILL.md` or `skill-lines.json`; its cases, references and mutants remain and its checks stay in the graded set of the guard cases. Currently `etag-on-reads` and `request-bodies-required` in `api-design`.
- The A24 `change` log entry of `api-design` names the previous hash as `e09823ded877`; it was `0c62101fa25f`. The correction is in `api-design/PROGRESS.md`; the log was not rewritten.
- Measured for the A24 demotion: api-design guards 37 to 29 of 84 (p = 0.13, not significant, direction down). Watch it in the full re-run.
- The `ef-linq` and `unit-testing` cell counts in `docs/report-data.json` are typed from their `PROGRESS.md` tables, not computed from run files.
