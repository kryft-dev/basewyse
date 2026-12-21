// Typeahead matching for pickers, menus and the command menu: word starts beat substrings, which
// beat letters in order. Returns null for no match.

export interface Match {
  score: number;
  /** [start, end) ranges of `text` that matched, to draw in bold. */
  ranges: Array<[number, number]>;
}

export function match(
  query: string,
  text: string,
  keywords: ReadonlyArray<string> = [],
): Match | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return { score: 0, ranges: [] };
  }
  const t = text.toLowerCase();
  const at = t.indexOf(q);
  if (at === 0) {
    return { score: 100 - t.length / 100, ranges: [[0, q.length]] };
  }
  if (at > 0) {
    const wordStart = /[\s\-·#/(]/.test(t[at - 1] ?? "");
    return { score: (wordStart ? 80 : 60) - at / 100, ranges: [[at, at + q.length]] };
  }
  for (const word of keywords) {
    if (word.toLowerCase().includes(q)) {
      return { score: 40, ranges: [] };
    }
  }
  // Several words, in any order: "light theme" finds "Switch to light theme" and "theme light".
  const words = q.split(/\s+/);
  if (words.length > 1) {
    const hay = [t, ...keywords.map((word) => word.toLowerCase())].join(" ");
    if (words.every((word) => hay.includes(word))) {
      const ranges = words.flatMap((word): Array<[number, number]> => {
        const found = t.indexOf(word);
        return found < 0 ? [] : [[found, found + word.length]];
      });
      return { score: 50 - (words.length - ranges.length) * 5, ranges: mergeRanges(ranges) };
    }
  }
  // Initials and letters in order: "mw" finds "My work".
  const ranges: Array<[number, number]> = [];
  let from = 0;
  for (const char of q) {
    if (char === " ") {
      continue;
    }
    const found = t.indexOf(char, from);
    if (found < 0) {
      return null;
    }
    const last = ranges.at(-1);
    if (last && last[1] === found) {
      last[1] = found + 1;
    } else {
      ranges.push([found, found + 1]);
    }
    from = found + 1;
  }
  return { score: 20 - ranges.length, ranges };
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = out.at(-1);
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      out.push([start, end]);
    }
  }
  return out;
}
