#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
model=$(./node_modules/.bin/bun --no-env-file -e 'import {model} from "./src/embeddings/space.ts"; console.log(model)')
revision=$(./node_modules/.bin/bun --no-env-file -e 'import {revision} from "./src/embeddings/space.ts"; console.log(revision)')
base="cache/$model/$revision"
mkdir -p "$base/onnx"
for path in config.json tokenizer.json tokenizer_config.json onnx/model_quantized.onnx; do
    if ! test -s "$base/$path"; then
        curl -fsSL --retry 3 "https://huggingface.co/$model/resolve/$revision/$path" -o "$base/$path.part"
        mv "$base/$path.part" "$base/$path"
    fi
done
./node_modules/.bin/bun --no-env-file src/embeddings/encoder.ts probe
