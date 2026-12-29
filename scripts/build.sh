#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
test "$(bun --version)" = "1.5.0"

bun run generate:mcp
mkdir -p bin
case "${1:-all}" in
  all)
    bun compile src/server.ts --outfile bin/server
    bun compile src/cli.ts --outfile bin/alexandria
    bun compile src/evaluation/benchmark.ts --outfile bin/benchmark
    ;;
  vercel)
    mkdir -p public
    touch public/.gitkeep
    ;;
  *) echo "Unknown build target" >&2; exit 1 ;;
esac

bun compile src/discord/sync.ts --outfile bin/discord
./bin/discord --probe
sh src/embeddings/fetch.sh
bun compile src/embeddings/worker.ts --external sharp --external onnxruntime-node \
  --aot-allow-code-from-disk --outfile bin/embeddings
./bin/embeddings --probe
