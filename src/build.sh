#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
test "$(bun --version)" = "1.5.0"

build_job() {
  case "$1" in
    discord) bun compile src/discord/sync.ts --outfile bin/discord ;;
    embeddings)
      sh src/embeddings/fetch.sh
      bun compile src/embeddings/worker.ts --external sharp --external onnxruntime-node \
        --aot-allow-code-from-disk --outfile bin/embeddings
      ;;
    *) echo "Expected ALEXANDRIA_JOB=discord or embeddings" >&2; exit 1 ;;
  esac
  "./bin/$1" --probe
}

mkdir -p bin
case "${1:-all}" in
  all)
    bun compile src/server.ts --outfile bin/server
    bun compile src/cli.ts --outfile bin/alexandria
    bun compile src/search/benchmark.ts --outfile bin/benchmark
    bun compile src/embeddings/sync.ts --outfile bin/worker
    build_job discord
    build_job embeddings
    ;;
  vercel)
    mkdir -p public
    touch public/.gitkeep
    build_job "${ALEXANDRIA_JOB:?Missing ALEXANDRIA_JOB}"
    ;;
  *) echo "Unknown build target" >&2; exit 1 ;;
esac
