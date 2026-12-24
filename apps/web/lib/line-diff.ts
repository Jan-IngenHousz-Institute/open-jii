export type DiffLineType = "same" | "add" | "del";

export interface DiffLine {
  type: DiffLineType;
  text: string;
}

/**
 * Standard LCS line diff between two blocks of text. Returns the merged line
 * sequence tagged as unchanged / added / removed, suitable for a red-green
 * rendering. Empty input is treated as zero lines (not one blank line).
 */
export function lineDiff(oldText: string, newText: string): DiffLine[] {
  const oldLines = oldText.length ? oldText.split("\n") : [];
  const newLines = newText.length ? newText.split("\n") : [];
  // The table grows with both lengths, so what the texts start and end with in common stays out.
  const shorter = Math.min(oldLines.length, newLines.length);
  let start = 0;
  while (start < shorter && oldLines[start] === newLines[start]) start++;
  let end = 0;
  while (end < shorter - start && oldLines.at(-1 - end) === newLines.at(-1 - end)) end++;
  const a = oldLines.slice(start, oldLines.length - end);
  const b = newLines.slice(start, newLines.length - end);
  const same = (text: string): DiffLine => ({ type: "same", text });
  const m = a.length;
  const n = b.length;

  // lcs[i][j] = length of the longest common subsequence of a[i:] and b[j:].
  const lcs: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }

  const out = oldLines.slice(0, start).map(same);
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push(same(a[i]));
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      out.push({ type: "del", text: a[i] });
      i++;
    } else {
      out.push({ type: "add", text: b[j] });
      j++;
    }
  }
  while (i < m) out.push({ type: "del", text: a[i++] });
  while (j < n) out.push({ type: "add", text: b[j++] });
  return [...out, ...oldLines.slice(oldLines.length - end).map(same)];
}

/** Whether a diff contains any add/del lines. */
export function hasChanges(lines: DiffLine[]): boolean {
  return lines.some((l) => l.type !== "same");
}
