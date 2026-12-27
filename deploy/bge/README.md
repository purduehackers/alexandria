# Offline embedding adapter

Run these commands in this directory on the encoder host. Bun 1.4 and curl are required. The fetch step downloads the pinned [Xenova BGE Small](https://huggingface.co/Xenova/bge-small-en-v1.5) weights and tokenizer, then verifies their hashes. Subsequent inference uses only local files.

```sh
bun install --frozen-lockfile
./fetch.sh
bun --no-env-file embed.ts probe
```

Set `ALEXANDRIA_RUNTIME` to the absolute path printed by `command -v bun` and `ALEXANDRIA_ENCODER` to the absolute path of `embed.ts`. On the machine running the model leave `ALEXANDRIA_HOST` empty. A separate client can set it to an SSH destination with noninteractive key authentication and a known host key. The two paths then refer to that host.

The worker sends a JSON array of up to 256 texts on stdin. The helper uses q8 CPU weights, CLS pooling, unit normalization, 384 dimensions and a 512-token cap. It applies the search instruction only in query mode. The [Blood adapter](../../pkg/embeddings/embeddings.blood) validates the receipt and little-endian float32 data before writing a batch. Do not log stdin or stdout. They can contain private text or vectors.
