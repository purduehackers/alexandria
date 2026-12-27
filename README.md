# Alexandria

Search an organizer archive from the terminal. Each result points to the original Discord message. Read the exchange before treating a search hit as evidence.

```sh
alexandria search "How do we engrave pearlescent acrylic?"
alexandria lexical '"Hack Night"'
alexandria context MESSAGE_ID
alexandria related MESSAGE_ID
alexandria status
```

Use the last number in a Discord link for `MESSAGE_ID`. Only `search` needs a live query encoder. `related` uses the stored body vector and skips the original. `context` shows the author, time in West Lafayette, explicit parent, up to eight direct replies and up to three earlier and four later posts within twelve minutes. Nearby posts may belong to another conversation. Read linked originals for long passages and attachments.

## How it works

```text
Discord → existing hourly ingest → organizer.messages + passages + channels
                                   ├── TIN → body ranks and field ranks
                                   └── live text views → SHA-256 → missing inputs
                                                                   ↓
                                              hourly Blood sync → BGE → pgvector
                                                                    ↓
question → TIN + one BGE query → three ranked lists → Blood rank fusion
                                                     ↓
                                     cited excerpts → context / related
```

- The Blood executable owns argument validation, bounded sync, reciprocal rank fusion and presentation. It gives each matching list one vote of `1 / (60 + rank)` per message. It shows up to twelve hits with source ranks and the first matching excerpt.
- The SQL views represent exact UTF-8 bodies, channel name plus newline plus body, and linked passages including OCR. Identical inputs share a vector within a model space. Message IDs and provenance stay in the live views. An edit detaches the old hash immediately. An unused embedding can remain in storage.
- Python adapters handle verified TLS, SQL, binary COPY, cache reads and encoder transport. The existing pinned BGE runner is an external dependency on the encoder host. [Setup and operations](docs/operations.md) covers the contract.
- Hybrid search combines up to 100 candidates each from TIN body search, TIN passage search and exact pgvector cosine search. The dense rank uses the best matching representation for each original. It scans the active space and resolves the nearest hashes to current messages, retrying without the prefix cap if needed. Exact search can take several seconds. Use `lexical` for a quick lookup.
- This is first-stage retrieval and manual source reading. It does not implement the entire experimental evidence loop or generate prose answers. The earlier research command is independent.

## Development

Install [Blood](https://blood-lang.org/) 0.0.23, Python 3.13 and uv. From the checkout run the following.

```sh
uv venv --python 3.13
uv pip install -r requirements.txt
blood check
blood lint
blood test
.venv/bin/python -m unittest discover -s tests
blood build -o alexandria
./alexandria --help
```

Tests use synthetic inputs. Invoke the built executable from the checkout root so it can find the adapters. An installed shell wrapper may change into this directory first.

## Data and evaluation

Keep credentials, actual messages, query outputs, private benchmarks, encoder weights and vector files outside Git. An authenticated database reader can see the entire configured archive. Do not expose this CLI as a public endpoint.

See the [experiment ledger](docs/experiments.md) for matched retrieval results and the [evaluation plan](docs/evaluation.md) for testing new encoders. Corpus coverage, citation recall and ability to answer a question are separate measures.
