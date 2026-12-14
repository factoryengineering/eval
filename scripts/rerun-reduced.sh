#!/usr/bin/env bash
# Reduced re-run: unique-id-insert-first (idempotent-writes, 7 trials) and contract-without-entities (api-design, 14 trials),
# each with the guards, fresh (no --resume), in parallel at 4 sessions each (8 total).
# Builds once so the two runs do not race on dist/. Logs go to logs/reduced-<stamp>-<skill>.log.
# Usage: scripts/rerun-reduced.sh      env: MODELS, CONCURRENCY
set -euo pipefail
cd "$(dirname "$0")/.."
MODELS=${MODELS:-haiku-5.5,sonnet-5.5,gpt-6-luna,swe-2}
CONCURRENCY=${CONCURRENCY:-4}
stamp=$(date -u +%Y-%m-%dT%H-%M-%SZ)
mkdir -p logs

npm run build:runner >/dev/null && npm run build:api >/dev/null && npx tsc
node scripts/check-skill-sync.mjs idempotent-writes
node scripts/check-skill-sync.mjs api-design

run() {
  local skill=$1 rule=$2 trials=$3
  grep -q "\"id\": \"$rule\"" "$skill/evals/lines.json" || { echo "unknown rule $rule"; return 1; }
  node dist/src/cli.js run --config "$skill/eval.config.json" --models "$MODELS" --lines "$rule" --guards --trials "$trials" \
    --cache "$skill/runs/completions-ablation.jsonl" --retry-errors --concurrency "$CONCURRENCY" \
    > "logs/reduced-$stamp-$skill.log" 2>&1
}

run idempotent-writes unique-id-insert-first 7 &
p1=$!
run api-design contract-without-entities 14 &
p2=$!
rc=0
wait $p1 || rc=1
wait $p2 || rc=1
echo "done rc=$rc (logs/reduced-$stamp-*.log)"
exit $rc
