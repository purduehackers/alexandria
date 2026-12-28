/** @fileoverview Bound the entire response. Only full original fields receive content receipts. */
import { encode } from "gpt-tokenizer/encoding/o200k_base";

import { clean, id } from "../../discord/message.ts";
import { digest } from "../../embeddings/space.ts";
import { link } from "../citations.ts";
import type { Field, Lead, Post, Ranked } from "./types.ts";

type Options = { guild: string; budget: number; seen: string[]; lead: Lead };
type Component = { id: string; kind: string; path: string; hash: string };
type Hit = {
  id: string;
  channel: string;
  time: string;
  snippet: string;
  visible: Component[];
  shown: string[];
};
const ordinary = { allowedSpecial: new Set<string>(), disallowedSpecial: new Set<string>() };

/** Treat control-token literals in archived text as ordinary text. */
export function cost(text: string) {
  return encode(text, ordinary).length;
}

function header(p: Post, guild: string, open: boolean) {
  const author = clean(p.displayName || p.username);
  const info = open ? " (" + clean(p.username) + ", " + p.authorId + ")" : "";
  const relation = p.replyTo
    ? " ↳" + p.replyTo
    : p.forwardedFrom
      ? " forwarded " + p.forwardedFrom
      : "";
  const channel =
    "#" + clean(p.channelName || p.channelId) + (open ? " (" + p.channelId + ")" : "");
  const time = new Date(p.sentAt).toISOString();
  const url = open
    ? "\n" +
      link({
        id: p.id,
        channel: p.channelId,
        guild,
        time,
        source: "seed",
        kind: "body",
        text: p.body,
      })
    : "";
  return (
    "[" +
    p.id +
    "] " +
    (open ? time : time.slice(0, 16) + "Z") +
    " " +
    author +
    info +
    " " +
    channel +
    relation +
    url
  );
}

function textOf(field: Field) {
  const body = clean(field.text);
  return body.replace(/https?:\/\/[^\s<>"'()]+/giu, (url) =>
    /[?&](?:ex|is|hm|token|signature|access_token|key|x-amz-signature)=|^https?:\/\/(?:cdn|media)\.discord(?:app)?\.(?:net|com)\/attachments\//iu.test(
      url,
    )
      ? "[redacted URL]"
      : url,
  );
}

function needsPreview(text: string, whole: string, opts: Options) {
  return opts.lead.open ? cost(whole) > opts.budget : cost(text) > Math.min(460, opts.budget - 90);
}

function snippet(candidate: Ranked, opts: Options, seen: Set<string>) {
  const { post, fields } = candidate;
  const opened = !!opts.lead.open;
  const head = header(post, opts.guild, opened);
  const parts: string[] = [],
    shown: string[] = [],
    visible: Component[] = [];
  for (const f of fields) {
    const hash = digest(f.text);
    const token = digest(JSON.stringify([post.id, f.kind, f.path, hash]));
    if (!opened && seen.has(token)) continue;
    const body = textOf(f);
    const label =
      f.kind === "body" ? "" : "[" + clean(f.kind) + (opened ? " " + clean(f.path) : "") + "] ";
    const text = label + body;
    const whole = head + "\n" + [...parts, text].join("\n") + "\n";
    const clipped = needsPreview(text, whole, opts);
    if (clipped && seen.has("preview-" + token) && !opened) continue;
    const marker = opened ? "… [partial]" : "… [open]";
    const piece = clipped ? label + Array.from(body).slice(0, 340).join("") + marker : text;
    if (cost(head + "\n" + [...parts, piece].join("\n") + "\n") > opts.budget) continue;
    parts.push(piece);
    shown.push(clipped ? "preview-" + token : token);
    if (!clipped && body !== "…" && body === clean(f.text))
      visible.push({ id: post.id, kind: f.kind, path: f.path, hash });
  }
  return {
    id: post.id,
    channel: post.channelId,
    time: post.sentAt,
    snippet: head + "\n" + parts.join("\n"),
    shown,
    visible,
  };
}

/** Keep stable Discord IDs across calls. Explicit opens can repeat content to recover a full citation. */
export function display(ranked: Ranked[], opts: Options) {
  const seen = new Set(opts.seen);
  const hits: Hit[] = [];
  const lead = "";
  let output = "";
  for (const candidate of ranked) {
    const { post } = candidate;
    if (
      !id(post.id) ||
      !id(post.channelId) ||
      !id(post.authorId) ||
      !Number.isFinite(Date.parse(post.sentAt))
    )
      continue;
    const entry = snippet(candidate, opts, seen);
    if (!entry.shown.length) continue;
    const block = output + (output ? "\n" : "") + entry.snippet + "\n";
    if (cost(block) > opts.budget) break;
    hits.push(entry);
    output = block;
    for (const token of entry.shown) seen.add(token);
  }
  const empty = hits.length ? "" : "No new matching sources.\n";
  return { hits, lead, empty, output: lead + empty + output };
}
