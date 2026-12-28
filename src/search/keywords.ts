export const filler = new Set(
  "a an and are as at be by can could did do does for from get had has have how i in is it its last me my of on or our please should so that the their they this to us was we were what when where which who why will with would you your".split(
    " ",
  ),
);

function tokens(text: string, quoted: boolean) {
  const terms: string[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = Array.from(match[0]).slice(0, 80).join("").toLowerCase();
    if (
      !quoted &&
      word === "s" &&
      /['’]/u.test(text[match.index - 1] ?? "") &&
      text[match.index + 1] !== "_"
    )
      continue;
    terms.push(word);
  }
  return terms;
}

/** Rebuild TIN syntax from terms. Keep deliberate phrase and repetition constraints. */
export function plans(text: string) {
  const phrases: string[] = [];
  const rest = text.replace(/"([^"]*)"/gu, (_, part: string) => {
    const phrase = tokens(part, true).join(" ");
    if (phrase) phrases.push(`"${phrase}"`);
    return " ";
  });
  const terms = [...new Set(tokens(rest, false).filter((word) => !filler.has(word)))].slice(0, 16);
  if (phrases.length) return [[...phrases, ...terms].join(" ")];
  const anchor = terms.join(" ");
  return terms.length < 2 ? terms : [anchor, `[${anchor}]`];
}
