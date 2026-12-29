#!/usr/bin/env bash
set -euo pipefail

runner_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
tooling=$(cd -- "$runner_dir/../../.." && pwd)
workspace=$(dirname -- "$tooling")
packages="$workspace/aeon/implementations/typescript/packages"

for directory in "$runner_dir" "$tooling" "$tooling/tools/projected-aeon" \
  "$tooling/tools/aes-cast" \
  "$tooling/converters/format-adapters/alog-core" "$tooling/converters/format-adapters/yaml-core"; do
  npm ci --ignore-scripts --no-audit --no-fund --prefix "$directory"
done

# The adapter tests load AEON from its usual sibling layout.
mkdir -p "$packages"
for package in aes canonical core finalize sdk aeos; do
  npm_name="aeon-$package"
  if [[ "$package" == aeos ]]; then
    npm_name=aeos-core
  fi
  target="$runner_dir/node_modules/@altopelago/$npm_name"
  link="$packages/$package"
  if [[ -L "$link" && "$(readlink "$link")" == "$target" ]]; then
    continue
  fi
  if [[ -e "$link" || -L "$link" ]]; then
    printf 'Package path is already occupied: %s\n' "$link" >&2
    exit 1
  fi
  ln -s "$target" "$link"
done

export AEOS_FIXTURE_CONTRACT=0.21.0
export AEONITE_CTS_ROOT="$workspace/aeonite-cts/cts"
# Test the default mapping of the locked Core package.
unset AEON_CORE_TELEX_HEADER_MAPPING_REVISION
export AEON_CORE_MODULE="$packages/core/dist/index.js"
export SANSA_AEON_CORE_MODULE="$AEON_CORE_MODULE"
export SANSA_AEON_AES_MODULE="$packages/aes/dist/index.js"

reporter=$(node --input-type=module -e '
  import { pathToFileURL } from "node:url";
  console.log(pathToFileURL(process.argv[1]).href);
' "$runner_dir/strict-tap.mjs")
export NODE_OPTIONS="--test-reporter=$reporter"

node --test "$runner_dir/strict-tap.test.mjs"
npm --prefix "$tooling" run test:projected-aeon
npm --prefix "$tooling/tools/aes-cast" test
npm --prefix "$tooling" run test:adapters
