#!/usr/bin/env bash
# Optional isolated probes; not production Prisma native engine or x settlement e2e.
# Prerequisite (no project manifest/lock changes):
# npm install --prefix node_modules/.cache/prisma-wasm-probe/deps --no-save --package-lock=false --ignore-scripts @prisma/adapter-libsql@5.22.0 @libsql/client@0.8.1
set -euo pipefail
cd "$(dirname "$0")/.."
node -e "require.resolve('./node_modules/.cache/prisma-wasm-probe/deps/node_modules/@prisma/adapter-libsql');require.resolve('./node_modules/.cache/prisma-wasm-probe/deps/node_modules/@libsql/client')" || {
  echo 'Install the optional probe dependencies stated in this script first.' >&2; exit 1;
}
probe_dir=node_modules/.cache/prisma-wasm-probe
mkdir -p "$probe_dir"
node - <<'JS'
const fs = require('node:fs')
const schema = fs.readFileSync('prisma/schema.prisma', 'utf8').replace(
  'provider = "prisma-client-js"',
  'provider = "prisma-client-js"\n  previewFeatures = ["driverAdapters"]\n  output = "./client"'
)
fs.writeFileSync('node_modules/.cache/prisma-wasm-probe/schema.prisma', schema)
JS
# /bin/true is only a generator placeholder; the probe uses the bundled WASM engine.
PRISMA_QUERY_ENGINE_LIBRARY=/bin/true PRISMA_SCHEMA_ENGINE_BINARY=/bin/true \
  ./node_modules/.bin/prisma generate --schema "$probe_dir/schema.prisma"
cat > "$probe_dir/client/wasm-worker-loader.mjs" <<'JS'
import { readFileSync } from 'node:fs'
export default Promise.resolve({ default: new WebAssembly.Module(readFileSync(new URL('./query_engine_bg.wasm', import.meta.url))) })
JS
node --import ./test/harness/register.mjs tests/integration-optional/reward-ledger-prisma-wasm.ts
node --import ./test/harness/register.mjs tests/integration-optional/reward-sale-prisma-wasm.ts
