#!/usr/bin/env bash
set -euo pipefail
# The emulator action executes a single command; keep discovery and invocation
# in one shell rather than relying on environment across multiple action commands.
artifact_root=.tools/v3-device/artifact
output=.tools/v3-device/evidence
mkdir -p "$output"
mapfile -d '' -t evidence < <(find "$artifact_root" -name android-integrity.json -type f -print0)
if [ "${#evidence[@]}" -ne 1 ]; then
  printf '%s\n' 'Expected one verified APK integrity record' >&2
  printf '%s\n' '{"passed":false,"reason":"missing or ambiguous verified preview artifact"}' > "$output/failure.json"
  exit 1
fi
python3 v3/scripts/android-offline-smoke.py --artifact "$(dirname "${evidence[0]}")" --source "$GITHUB_SHA" --output "$output"
test -s "$output/offline-smoke.json"
