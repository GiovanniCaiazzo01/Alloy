#!/usr/bin/env bash
set -eu
if [[ $ALLOW_PROJECT_CODE != true || ( $FAIL_ON != change && $FAIL_ON != error ) ]]; then
  echo 'Set allow-project-code to true and fail-on to change or error.' >&2
  exit 2
fi
temp=$(mktemp -d "$RUNNER_TEMP/alloy-visual.XXXXXXXX")
trap 'rm -rf -- "$temp"' EXIT
code=0
node "$GITHUB_ACTION_PATH/../../../crates/alloy-cli/src/visual.ts" compare \
  "$BASE_REF" "$HEAD_REF" "$FIXTURE" "$temp/report.html" --allow-project-code \
  >"$temp/result.json" 2>/dev/null || code=$?

# Only allow fixed labels and numeric counts into the runner summary.
node --input-type=module - "$code" "$temp/result.json" <<'JS'
import { appendFileSync, readFileSync } from 'node:fs'
let message = 'error'
process.exitCode = 2
try {
  const {status,pixels} = JSON.parse(readFileSync(process.argv[3],'utf8'))
  const code = Number(process.argv[2])
  if (Number.isSafeInteger(pixels) && ((status === 'passed' && code === 0) || (status === 'changed' && code === 1))) {
    message = status+' · '+pixels+' changed pixels'
    process.exitCode = process.env.FAIL_ON === 'error' ? 0 : code
  }
} catch { /* Keep diagnostics private. */ }
appendFileSync(process.env.GITHUB_STEP_SUMMARY,'Alloy visual comparison · '+message+'\n')
JS
