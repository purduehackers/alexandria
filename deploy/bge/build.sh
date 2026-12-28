#!/bin/sh
set -eu
if [ -x node_modules/@oven/bun-linux-x64/bin/bun ]; then
  export PATH="$PWD/node_modules/@oven/bun-linux-x64/bin:$PATH"
fi
test "$(bun --version)" = "1.5.0"
sh fetch.sh
mkdir -p dist
bun compile worker.ts --external sharp --external onnxruntime-node --aot-allow-code-from-disk --outfile dist/worker
./dist/worker --probe
