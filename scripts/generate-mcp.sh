#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
XMCP_TELEMETRY_DISABLED=1 bun --bun run xmcp build

# XMCP emits JavaScript that imports .ts tools. Vercel compiles the tools to .js
# but leaves those imports unchanged. Bun also resolves .js to .ts in development.
tsc --ignoreConfig --allowJs --rewriteRelativeImportExtensions --noCheck --noResolve \
  --target esnext --module esnext --outDir .xmcp/rewritten .xmcp/adapter/index.js
mv .xmcp/rewritten/index.js .xmcp/adapter/index.js
