/** @fileoverview Score unique ranked sources against the private TSV judgments. */
import { Result } from "better-result";

import { failure } from "../config.ts";

type Pair = { id: string; wanted: Set<string>; seen: Set<string> };

function parse(text: string, queries: Map<string, Pair>, file: "gold" | "ranked", k: number) {
  if (!text) return Result.ok();
  for (const [line, row] of text
    .replace(/\r?\n$/u, "")
    .split(/\r?\n/u)
    .entries()) {
    const [id, source, extra] = row.split("\t");
    const where = `${file} line ${line + 1}`;
    if (!id?.trim() || !source?.trim() || extra !== undefined)
      return Result.err(failure(`${where}: expected two nonempty tab-separated IDs`));
    const query = queries.get(id);
    if (file === "ranked") {
      if (!query || source === "-")
        return Result.err(failure(`${where}: unknown query or reserved source ID`));
      if (query.seen.size < k) query.seen.add(source);
      continue;
    }
    if (query && (!query.wanted.size || source === "-"))
      return Result.err(failure(`${where}: unanswerable query must appear alone`));
    const current = query ?? { id, wanted: new Set<string>(), seen: new Set<string>() };
    if (current.wanted.has(source)) return Result.err(failure(`${where}: duplicate reference`));
    if (source !== "-") current.wanted.add(source);
    queries.set(id, current);
  }
  return Result.ok();
}

function rate(n: number, total: number) {
  return total ? `${n / total} (${n}/${total})` : "n/a (0/0)";
}

/** Count unanswerable queries separately. Validate trailing ranks even beyond the cutoff. */
export function evaluate(gold: string, ranked: string, k: number) {
  if (!Number.isSafeInteger(k) || k <= 0) return Result.err(failure("Expected a positive cutoff."));
  const queries = new Map<string, Pair>();
  const refs = parse(gold, queries, "gold", k);
  if (refs.isErr()) return refs;
  if (!queries.size) return Result.err(failure("No queries."));
  const results = parse(ranked, queries, "ranked", k);
  if (results.isErr()) return results;
  let expected = 0,
    found = 0,
    complete = 0,
    total = 0,
    empty = 0,
    extra = 0;
  const output = ["query\treturned\tfound\texpected\tmissing_sources"];
  for (const { id, wanted, seen } of queries.values()) {
    const missing = [...wanted].filter((key) => !seen.has(key));
    const n = wanted.size - missing.length;
    output.push([id, seen.size, n, wanted.size, missing.join(", ")].join("\t"));
    if (!wanted.size) {
      if (seen.size) extra++;
      continue;
    }
    total++;
    expected += wanted.size;
    found += n;
    if (!seen.size) empty++;
    if (!missing.length) complete++;
  }
  output.push(
    "",
    `Micro recall@${k}  ${rate(found, expected)}`,
    `Complete set@${k}  ${rate(complete, total)}`,
    `Answerable without results  ${empty}/${total}`,
    `Unanswerable with results  ${extra}/${queries.size - total}`,
  );
  return Result.ok({
    found,
    expected,
    complete,
    total,
    empty,
    extra,
    output: output.join("\n") + "\n",
  });
}

if (import.meta.main) {
  const [gold, ranked, k] = Bun.argv.slice(2);
  if (!gold || !ranked || !k || Bun.argv.length !== 5) {
    console.error("Usage: benchmark GOLD.tsv RANKED.tsv K");
    process.exitCode = gold === "--help" ? 0 : 2;
  } else {
    const files = await Result.tryPromise(async () =>
      Promise.all([Bun.file(gold).text(), Bun.file(ranked).text()]),
    );
    if (files.isErr()) {
      console.error("Failed to read TSV files.");
      process.exitCode = 1;
    } else {
      const scored = evaluate(...files.value, Number(k));
      if (scored.isErr()) {
        console.error(scored.error.message);
        process.exitCode = 2;
      } else process.stdout.write(scored.value.output);
    }
  }
}
