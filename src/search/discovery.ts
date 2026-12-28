/** @fileoverview Track distinct statements and reformulate searches using only earlier cited passages. */
import { link, valid, type Citation } from "./citations.ts";
import { filler } from "./keywords.ts";
import { resultLimit } from "./rank.ts";

const roundLimit = 3;

function mentionLabel(together: number, total: number) {
  if (together === 2) return "repeated";
  if (together) return "one mention";
  return total ? "only separate mentions" : "missing";
}

function words(text: string) {
  const out = new Set<string>();
  for (const chunk of text.toLowerCase().split(/\s+/u)) {
    if (chunk.includes("://") || /^(?:<[@#]|www\.)/u.test(chunk)) continue;
    for (const token of chunk.match(/[\p{L}\p{N}]+/gu) ?? []) {
      if (token !== "s" && !filler.has(token) && Buffer.byteLength(token) <= 80) out.add(token);
    }
  }
  return [...out];
}
type Source = Citation & { terms: string[]; round: number; lead: boolean };

function distinct(source: Source) {
  return source.text.trim().toLowerCase();
}

/** Keep the three-round budget separate from the number of messages read per round. */
export class Discovery {
  readonly question: string;
  readonly terms: string[];
  readonly searches: string[] = [];
  readonly sources: Source[] = [];
  added = 0;
  rejected = 0;
  constructor(question: string) {
    this.question = question.trim();
    this.terms = words(this.question);
  }
  witnesses(term: string, anchor = "") {
    const seen = new Set<string>(),
      refs: string[] = [];
    for (const [i, s] of this.sources.entries()) {
      if (
        s.lead ||
        !s.terms.includes(term) ||
        (anchor && !s.terms.includes(anchor)) ||
        seen.has(distinct(s))
      )
        continue;
      seen.add(distinct(s));
      refs.push(`[${i + 1}]`);
      if (refs.length === 2) break;
    }
    return refs;
  }
  subject() {
    return (
      this.terms.find((t) => this.witnesses(t).length) ??
      this.terms.reduce((a, t) => (t.length > a.length ? t : a), "")
    );
  }
  weakest(anchor: string) {
    let gap = "",
      best = 2;
    for (const term of this.terms) {
      const n = this.witnesses(term, anchor).length;
      if (n < best || (n === best && n < 2 && gap === anchor)) {
        gap = term;
        best = n;
      }
    }
    return gap;
  }
  feedback(anchor: string) {
    const counts = new Map<string, number>(),
      seen = new Set<string>();
    for (const s of this.sources) {
      if (s.lead || !s.terms.includes(anchor) || seen.has(distinct(s))) continue;
      seen.add(distinct(s));
      for (const term of s.terms)
        if (term.length >= 4 && term.length <= 40 && !this.terms.includes(term))
          counts.set(term, (counts.get(term) ?? 0) + 1);
    }
    return [...counts].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  }
  stop() {
    if (!this.question) return "Empty question.";
    if (!this.searches.length) return "";
    if (!this.terms.length) return "No terms available to refine.";
    if (this.question.includes('"')) return "Preserved the quoted search.";
    if (!this.weakest(this.subject())) return "Two linked mentions per term.";
    if (this.searches.length >= roundLimit) return "Three-search limit reached.";
    if (this.searches.length > 1 && !this.added) return "No new messages in the follow-up.";
    return "";
  }
  next() {
    if (this.stop()) return "";
    if (!this.searches.length) return this.question;
    const anchor = this.subject(),
      gap = this.weakest(anchor);
    const focused = anchor === gap ? anchor : `${anchor} ${gap}`;
    const lead = this.feedback(anchor);
    const options = [
      !this.witnesses(anchor).length && anchor,
      this.searches.length === 1 && focused,
      lead && `${focused} ${lead}`,
      gap,
      anchor,
    ];
    const previous = new Set(this.searches.map((q) => words(q).sort().join(" ")));
    for (const q of options) if (q && !previous.has(words(q).sort().join(" "))) return q;
    return "";
  }
  record(matches: Citation[]) {
    const q = this.next();
    if (!q) return;
    this.searches.push(q);
    this.added = 0;
    for (const row of matches.slice(0, resultLimit)) {
      if (!valid(row) || /\p{Cc}/u.test(row.text)) {
        this.rejected++;
        continue;
      }
      if (this.sources.some((s) => s.id === row.id)) continue;
      const terms = words(row.text);
      const lead =
        !terms.length || row.text.trim().endsWith("?") || row.text.trim() === "[no text]";
      this.sources.push({ ...row, terms, round: this.searches.length, lead });
      this.added++;
    }
  }
  coverage(anchor: string, linked: number) {
    if (!this.sources.length) return "No usable citations.";
    if (!linked) return "Only leads. No matching statement was found.";
    if (linked < this.terms.length)
      return `Partial coverage. ${linked} of ${this.terms.length} terms occur with “${anchor}”.`;
    return `All tracked terms occur with “${anchor}”. This checks wording only.`;
  }
  report() {
    const lines = [
      `Evidence search · ${this.searches.length}/${roundLimit} searches · ${this.sources.length} messages`,
    ];
    for (const [i, q] of this.searches.entries()) lines.push(`Search ${i + 1}  ${q}`);
    const next = this.next();
    lines.push(
      next ? `Next search  ${next}` : `Stopped. ${this.stop() || "No distinct follow-up."}`,
    );
    if (this.rejected) lines.push(`Skipped ${this.rejected} invalid citation rows.`);
    const anchor = this.subject();
    let linked = 0;
    if (anchor) lines.push(`\nMentions alongside “${anchor}” · up to two distinct texts per term`);
    for (const term of this.terms) {
      const refs = this.witnesses(term, anchor);
      if (refs.length) linked++;
      const all = refs.length ? refs : this.witnesses(term);
      const label = mentionLabel(refs.length, all.length);
      lines.push([`  ${term}  ${label}`, ...all].join(" "));
    }
    lines.push(this.coverage(anchor, linked));
    lines.push(
      "Answer sufficiency requires review. Check original conversations for context, contradictions and later changes.",
    );
    for (const [i, s] of this.sources.entries())
      lines.push(
        `\n[${i + 1}] ${s.time.slice(0, 10)} · search ${s.round}${s.lead ? " · lead only" : ""}\n   ${s.text}\n   ${link(s)}`,
      );
    return lines.join("\n") + "\n";
  }
}
