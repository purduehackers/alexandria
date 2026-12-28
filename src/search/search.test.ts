import { test, expect } from "bun:test";

import { clean, id } from "../discord/message.ts";
import { type Citation, type Row, timeline, valid } from "./citations.ts";
import { Discovery } from "./discovery.ts";
import { plans } from "./keywords.ts";
import { append, fuse, render } from "./rank.ts";
import { request } from "./request.ts";

function row(key: number, text = "Café lease", source = "body"): Citation {
  return {
    id: String(key),
    guild: "34",
    channel: "12",
    time: "2026-12-27T14:05:08-05:00",
    kind: "body",
    source,
    text,
  };
}

test("TIN queries discard untrusted syntax and keep explicit phrases", () => {
  expect(plans("What's [night] OR ☀ * café café?")).toEqual(["night café", "[night café]"]);
  expect(plans('"a [new] york" @test -word')).toEqual(['"a new york" test word']);
  expect(plans("what is it")).toEqual([]);
  expect(plans("[]")).toEqual([]);
  expect(plans('"what is it"')).toEqual(['"what is it"']);
});

test("quoted filler, possessives and non-ASCII words survive tokenization", () => {
  expect(plans('Al’s lamp "a a Lamp\'s" "the 📚 shelf" lamp')).toEqual([
    '"a a lamp s" "the shelf" al lamp',
  ]);
  expect(plans('"unclosed lamp')[0]).toBe("unclosed lamp");
  expect(plans("s’start café_東京")[0]).toBe("s start café 東京");
  expect(plans("A’s_by")[0]).toBe("s");
});

test("word limits apply to Unicode scalars, term limits to unique words", () => {
  const word = "É".repeat(81);
  expect(plans(word + " " + word)).toEqual(["é".repeat(80)]);
  expect(plans("one one 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17")[0]).toBe(
    "one 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16",
  );
});

test("snowflakes are canonical positive PostgreSQL bigint strings", () => {
  expect(id("9223372036854775807")).toBe(true);
  for (const key of [
    "",
    "0",
    "012",
    "+12",
    "-12",
    "12\n",
    "9223372036854775808",
    "18446744073709551616",
  ])
    expect(id(key)).toBe(false);
});

test("terminal output strips controls and preserves Unicode", () => {
  expect(clean("hi\u001b[2J\u0007\n\u2028\u009b\u202e\u2066\ufeff\u{e0001}text   ☀")).toBe(
    "hi [2J text ☀",
  );
  expect(clean("\t ")).toBe("…");
  expect(clean("a  b")).toBe("a b");
});

test("query length counts Unicode scalars and excludes malformed values", () => {
  const accepts = (value: string) => request.safeParse({ action: "search", value }).success;
  expect(accepts("🌎".repeat(400))).toBe(true);
  for (const value of ["", " \t\n", "🌎".repeat(401), "a\0b"]) expect(accepts(value)).toBe(false);
});

test("broader lexical hits backfill to 100 and preserve the first field", () => {
  const seen = new Map<string, Row>();
  const field = (key: number, text: string): Row => [
    "field",
    String(key),
    "12",
    "2026-12-27",
    "ocr",
    text,
  ];
  append([field(92, "image"), field(92, "duplicate")], seen);
  append(
    Array.from({ length: 120 }, (_, i) => field(i + 1, "caption")),
    seen,
  );
  expect(seen.size).toBe(100);
  expect(seen.get("92")?.[5]).toBe("image");
  expect([...seen.keys()].at(-1)).toBe("100");
});

test("each ranking contributes its best rank once", () => {
  const hits = fuse([row(1), row(2, "new", "dense"), row(1), row(1, "second", "dense")]);
  expect(hits[0]?.score).toBeCloseTo(1 / 61 + 1 / 62, 10);
  expect(hits[0]?.text).toBe("Café lease");
  expect(render(hits)).toContain("body #1, dense #2");
});

test("newer snowflakes win ties without losing integer precision", () => {
  const first = { ...row(1), id: "9007199254740992" },
    second = { ...row(2, "new", "dense"), id: "9007199254740993" };
  expect(fuse([first, second])[0]?.id).toBe(second.id);
  expect(fuse([second, first])[0]?.id).toBe(second.id);
});

test("at most twelve links are presented", () => {
  expect(
    render(fuse(Array.from({ length: 30 }, (_, i) => row(i + 1)))).match(/discord\.com/gu),
  ).toHaveLength(12);
});

test("invalid provenance and unknown rankings cannot generate links", () => {
  const broken = { ...row(1), time: "2026-02-30" };
  expect(valid(broken)).toBe(false);
  expect(fuse([broken, row(0), row(1, "unknown", "other")])).toEqual([]);
});

test("timeline requires one seed, unique IDs and valid timestamp offsets", () => {
  const seed = row(1, "question", "seed"),
    reply = row(2, "answer", "reply");
  expect(timeline([seed, reply], "1").isOk()).toBe(true);
  for (const rows of [[reply], [seed, seed], [{ ...seed, time: "2026-01-01" }], [seed, row(2)]])
    expect(timeline(rows, "1").isErr()).toBe(true);
});

test("a third query can learn a repeated location only from prior sources", () => {
  const loop = new Discovery("  Who signed the lease and paid rent?  ");
  expect(loop.next()).toBe("Who signed the lease and paid rent?");
  loop.record([row(1, "Lee signed the lease in Lafayette")]);
  expect(loop.next()).toBe("signed paid");
  loop.record([row(2, "Alex signed and paid in Lafayette")]);
  expect(loop.next()).toBe("signed rent lafayette");
  loop.record([row(3, "The signed agreement sets the rent at 800")]);
  loop.record([row(4, "Ignored")]);
  expect(loop.next()).toBe("");
  expect(loop.report()).toContain("Three-search limit");
  expect(loop.report()).toContain("signed  repeated [1] [2]");
  expect(loop.report()).toContain("https://discord.com/channels/34/12/1");
  expect(loop.report()).not.toContain("Ignored");
});

test("different sources prompt different follow-up terms", () => {
  const next = (excerpt: string) => {
    const loop = new Discovery("Which turbine blade failed?");
    loop.record([row(1, excerpt)]);
    return loop.next();
  };
  expect(next("A turbine blade is loose")).toBe("turbine failed");
  expect(next("The turbine failed yesterday")).toBe("turbine blade");
});

test("separate mentions need a bridge and cannot establish an answer", () => {
  const loop = new Discovery("turbine blade");
  loop.record([row(1, "A loose turbine"), row(2, "Replace the blade")]);
  expect(loop.report()).toContain("blade  only separate mentions [2]");
  expect(loop.next()).toBe("blade");
  loop.record([row(3, "Replace the turbine blade"), row(4, "New turbine blade ordered")]);
  expect(loop.stop()).toBe("Two linked mentions per term.");
  expect(loop.report()).toContain("Answer sufficiency requires review");
});

test("duplicate statements and invalid dates cannot inflate support", () => {
  const loop = new Discovery("Café lease");
  loop.record([row(0), { ...row(5), time: "2026-02-30" }, row(1), row(1), row(2, "CAFÉ LEASE")]);
  expect(loop.rejected).toBe(2);
  expect(loop.sources).toHaveLength(2);
  expect(loop.witnesses("lease")).toHaveLength(1);
});

test("preserve quotes and respect each round's cap", () => {
  const loop = new Discovery('"café lease"');
  loop.record(Array.from({ length: 14 }, (_, i) => row(i + 1)));
  expect(loop.sources).toHaveLength(12);
  expect(loop.next()).toBe("");
  expect(loop.stop()).toContain("quoted");
});

test("no progress stops expansion before a repeat search", () => {
  const loop = new Discovery("new turbine blade");
  loop.record([]);
  expect(loop.next()).toBe("turbine");
  loop.record([]);
  expect(loop.next()).toBe("");
  expect(loop.stop()).toContain("No new messages");
});

test("questions and URLs are leads only", () => {
  const loop = new Discovery("turbine blade");
  loop.record([row(1, "New turbine blade?"), row(2, "https://example.org/turbine/blade")]);
  expect(loop.witnesses("blade")).toHaveLength(0);
  expect(loop.report()).toContain("Only leads");
});
