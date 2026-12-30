/** @fileoverview Replay the citation and field budget cases against the real response builder. */
import { expect, test } from "bun:test";

import { check, parseConfig, type CheckProgress } from "tla";

import { schema } from "../tools/alexandria-research.ts";
import type { Post } from "./investigation/types.ts";
import { report } from "./research.ts";

const source = await Bun.file(import.meta.dir + "/Research.tla").text();
const post: Post = {
  id: "1",
  authorId: "2",
  channelId: "3",
  channelName: "test",
  username: "user",
  displayName: null,
  sentAt: "2026-03-04T00:00:00Z",
  replyTo: null,
  forwardedFrom: null,
  mentions: [],
  body: "",
  fields: [{ kind: "ocr", path: "attachments[0]", text: "Poster title" }],
};

test("research receives the complete question including trailing context", () => {
  const question =
    "Which decision changed? " + "Earlier context. ".repeat(40) + "Include the final vote.";
  expect(schema.parse({ question }).question).toBe(question);
});

test("research citations require complete eligible evidence, including image-only posts", async () => {
  for (const fault of ["none", "source", "budget", "missing"]) {
    const progress: CheckProgress[] = [];
    const result = await check({
      source,
      config: parseConfig(
        'SPECIFICATION Spec\nINVARIANT Safe\nPROPERTY Progress\nCONSTANT Fault = "' + fault + '"',
      ),
      workers: 1,
      seed: 1n,
      livenessCheck: "final",
      onProgress: (e) => progress.push(e),
      onFrontEnd: (warning) => expect(warning).toBe(false),
    });
    expect(
      progress.filter((e) =>
        [
          "warning",
          "failure",
          "liveness-skipped",
          "state-level-property",
          "constant-level-invariant",
          "endless-counter",
          "violation",
        ].includes(e.kind),
      ),
    ).toEqual([]);
    expect(result.failure).toBeUndefined();
    expect(result.mismatch).toBeUndefined();
    expect(result.status).toBe(fault === "none" ? "success" : "invariant-violation");
    if (fault === "none") {
      expect(result.queuedStates).toBe(0);
      expect(result.outDegrees?.reduce((sum, n) => sum + n, 0)).toBe(result.distinctStates);
      expect(
        progress.some(
          (e) => e.kind === "liveness-started" && e.isComplete && e.statistics.queuedStates === 0,
        ),
      ).toBe(true);
      expect(progress.some((e) => e.kind === "liveness-finished")).toBe(true);
    }
  }
  for (const valid of [true, false])
    for (const fits of [true, false]) {
      const output = report(
        [post],
        {
          findings: [{ text: "Title", sources: valid ? [0] : [0, 1] }],
          contradictions: [],
          gaps: [],
        },
        { ALEXANDRIA_GUILD_ID: "4" },
        fits ? 500 : 10,
      );
      expect(output.evidence[0]?.fields ?? []).toEqual(fits ? post.fields : []);
      expect(output.findings.length).toBe(Number(valid && fits));
    }
});
