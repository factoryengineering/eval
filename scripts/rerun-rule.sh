#!/usr/bin/env bash
# Re-runs one rule plus the guards, fresh, after a skill text change. Never passes --resume (a text change invalidates resumed trials).
# Usage: scripts/rerun-rule.sh <skill> <rule-id> [trials]      env: MODELS, CONCURRENCY (keep total sessions at about 8 or fewer)
# Prints the run file and journal it wrote, ready for compare-rule.mjs --to.
set -euo pipefail
cd "$(dirname "$0")/.."
skill=${1:?skill}; rule=${2:?rule id}; trials=${3:-7}
MODELS=${MODELS:-haiku-5.5,sonnet-5.5,gpt-6-luna,swe-2}
CONCURRENCY=${CONCURRENCY:-4}
home=$skill

npm run build:runner >/dev/null && npm run build:api >/dev/null && npx tsc
node scripts/check-skill-sync.mjs "$skill"
grep -q "\"id\": \"$rule\"" "$home/evals/lines.json" || { echo "unknown rule $rule"; exit 1; }

stamp=$(mktemp); trap 'rm -f "$stamp"' EXIT
node dist/src/cli.js run --config "$home/eval.config.json" --models "$MODELS" --lines "$rule" --guards --trials "$trials" \
  --cache "$home/runs/completions-ablation.jsonl" --retry-errors --concurrency "$CONCURRENCY"

echo; echo "written by this run:"
find "$home/runs" -maxdepth 1 -newer "$stamp" -name '20*.json' -o -maxdepth 1 -newer "$stamp" -name '20*.trials.jsonl' | sort
