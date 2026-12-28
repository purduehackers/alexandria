#!/bin/sh
set -eu
if [ -x node_modules/@oven/bun-linux-x64/bin/bun ]; then
  export PATH="$PWD/node_modules/@oven/bun-linux-x64/bin:$PATH"
fi
test "$(bun --version)" = "1.5.0"
mkdir -p dist
bun compile sync.ts --outfile dist/worker
./dist/worker --probe
