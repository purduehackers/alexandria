#!/bin/sh
set -eu
cd "$(dirname "$0")"
model=Xenova/bge-small-en-v1.5
revision=ea104dacec62c0de699686887e3f920caeb4f3e3
base="cache/$model/$revision"
mkdir -p "$base/onnx"
for path in config.json tokenizer.json tokenizer_config.json onnx/model_quantized.onnx; do
    if ! test -s "$base/$path"; then
        curl -fsSL --retry 3 "https://huggingface.co/$model/resolve/$revision/$path" -o "$base/$path.part"
        mv "$base/$path.part" "$base/$path"
    fi
done
bun --no-env-file embed.ts probe
