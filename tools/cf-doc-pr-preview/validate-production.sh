#!/usr/bin/env bash
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
TOOLS="$ROOT/tools/cf-doc-pr-preview"
OUTPUT=${1:?Provide a fresh empty scratch directory}
node "$TOOLS/prepare.mjs" "$OUTPUT" production
ln -s "$TOOLS/node_modules" "$OUTPUT/node_modules"
(
  cd "$OUTPUT"
  ./node_modules/.bin/cf build --mode production
)
node "$TOOLS/verify.mjs" artifact "$OUTPUT" production
(
  cd "$OUTPUT"
  ./node_modules/.bin/cf deploy --prebuilt --mode production --no-provision --dry-run
)
