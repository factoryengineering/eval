#!/usr/bin/env bash
# Completes the ablation of idempotent-writes and api-design and aggregates it for the report.
#   1. waits for any `run` already going (they journal every graded trial as they go),
#   2. repeats a resumed `run` per home until every trial of haiku, sonnet, luna and swe-2 is graded without a provider error (at most MAX_PASSES),
#   3. pools the run files and journals into docs/ablation-<skill>.json and commits the evidence.
# swe-2-flash is not run: it does not finish within the provider timeout on these prompts; its trials from earlier runs are pooled as they are.
# Safe to re-run: graded trials are reused (--resume), completions come from the cache, recorded provider errors are retried (--retry-errors).
set -u
cd "$(dirname "$0")/.."

MODELS=haiku-5.5,sonnet-5.5,gpt-6-luna,swe-2
MODEL_COUNT=4
MAX_PASSES=4
CONCURRENCY=4
HOMES=(idempotent-writes api-design)
per_model() { case $1 in idempotent-writes) echo 441 ;; api-design) echo 273 ;; esac; }
l3_baseline() { case $1 in idempotent-writes) echo idempotent-writes/runs/baseline-2026-11-19T13-43-43-321Z.json ;; api-design) echo api-design/runs/baseline-2026-11-19T13-45-57-807Z.json ;; esac; }

log() { echo "[$(date '+%F %T')] $*"; }

npx tsc || { log "tsc failed"; exit 1; }

log "waiting for runs already in progress"
while pgrep -f "dist/src/cli.js run" > /dev/null; do sleep 30; done

skill_hash() { shasum -a 256 ".devin/skills/$1/SKILL.md" | cut -c1-12; }

# Run files of the current skill text plus every journal of the ablation.
evidence_files() {
  local home=$1 hash; hash=$(skill_hash "$home")
  for f in "$home"/runs/2026-*.json; do
    [ -e "$f" ] || continue
    node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); process.exit((r.summary?.skillHash??r.skillHash)===process.argv[2]?0:1)' "$f" "$hash" && echo "$f"
  done
  for f in "$home"/runs/2026-*.trials.jsonl; do [ -e "$f" ] && echo "$f"; done
}

joined() { paste -sd, -; }

# Number of trials of the four models still without a graded result.
remaining() {
  local home=$1 files; files=$(evidence_files "$home" | joined)
  node -e '
    const fs = require("fs");
    const [files, per, modelCount, models] = [process.argv[1].split(",").filter(Boolean), Number(process.argv[2]), Number(process.argv[3]), process.argv[4].split(",")];
    const graded = new Set();
    for (const f of files) {
      const list = f.endsWith(".jsonl") ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map(JSON.parse) : JSON.parse(fs.readFileSync(f, "utf8")).trials;
      for (const t of list) if (models.includes(t.model) && !t.failures.some((x) => x.startsWith("provider error"))) graded.add([t.model, t.line, t.variant, t.caseId, t.trial].join("|"));
    }
    console.log(per * modelCount - graded.size);
  ' "$files" "$(per_model "$home")" "$MODEL_COUNT" "$MODELS"
}

for pass in $(seq 1 "$MAX_PASSES"); do
  left=0
  for home in "${HOMES[@]}"; do
    r=$(remaining "$home"); log "pass $pass: $home has $r trials left"; left=$((left + r))
  done
  [ "$left" -eq 0 ] && break
  pids=()
  for home in "${HOMES[@]}"; do
    [ "$(remaining "$home")" -eq 0 ] && continue
    resume=$(evidence_files "$home" | joined)
    cache="$home/runs/completions-ablation.jsonl"
    log "pass $pass: starting $home (concurrency $CONCURRENCY)"
    node dist/src/cli.js run --config "$home/eval.config.json" --models "$MODELS" --guards --trials 7 \
      --cache "$cache" --retry-errors ${resume:+--resume "$resume"} --concurrency "$CONCURRENCY" \
      > "/tmp/complete-ablation-$home-pass$pass.out" 2> "/tmp/complete-ablation-$home-pass$pass.err" &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do wait "$pid" || log "a run exited with an error; the journals keep what it graded"; done
done

for home in "${HOMES[@]}"; do
  log "final: $home has $(remaining "$home") trials of the four models without a graded result"
  files=()
  while IFS= read -r f; do files+=("$f"); done < <(evidence_files "$home")
  node docs/aggregate-ablation.mjs "$home/evals/lines.json" "docs/ablation-$home.json" --baseline "$(l3_baseline "$home")" "${files[@]}" || log "aggregation failed for $home"
done

git add -A idempotent-writes api-design docs
git add -f idempotent-writes/logs api-design/logs
git commit -q -m "Complete the ablation runs of idempotent-writes and api-design and aggregate them for the report.

Generated with [Devin](https://devin.ai)

Co-Authored-By: Devin <158243242+devin-ai-integration[bot]@users.noreply.github.com>" && log "committed" || log "nothing to commit"
log "done"
