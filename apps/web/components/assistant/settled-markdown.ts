import remend, { isWithinCodeBlock } from "remend";
import type { RemendOptions } from "remend";

const TABLE_LINE = /^\s*\|/;
/** A line that so far holds nothing but the start of a marker, such as `##`, `-` or `1.`. */
const BARE_MARKER = /^\s*(?:#{1,6}|[-*+_=~`>]+|\d{1,9}[.)]?)\s*$/;
const HALF_MARK = /\s*【\d*$/;
const HALF_LINK = /!?\[([^[\]]*)\]\([^()\s]*$/;
const INLINE_CODE = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;
const GROWING_MARKER = /[`*_~]+$/;

const OPTIONS: RemendOptions = {
  pendingInlineMarkers: true,
  // Every other bracket would lose its pair too, such as those of `values[0]` or `[0.2, 0.6]`.
  links: false,
  images: false,
  // The finished answer is drawn without these, so they would change what is on screen.
  katex: false,
  singleTilde: false,
  comparisonOperators: false,
};

/** Whether the text ends within inline code, which holds no link. A blank line ends the code too. */
function endsInCode(text: string) {
  const paragraph = text.split(/\n\s*\n/).at(-1) ?? "";
  return paragraph.replace(INLINE_CODE, "").includes("`");
}

/**
 * The part of a still growing Markdown text that later text will not turn into something else. A
 * table waits for its header, a row for its end and a marker for what it marks; a half link is its
 * text, and `remend` closes emphasis and code that are still open.
 */
export function settledMarkdown(text: string): string {
  const lines = text.split("\n");
  const last = lines.pop() ?? "";
  if (BARE_MARKER.test(last)) return lines.join("\n");
  if (isWithinCodeBlock(text, text.length)) return text;

  if (TABLE_LINE.test(last) || (last === "" && TABLE_LINE.test(lines.at(-1) ?? ""))) {
    const start = lines.findLastIndex((line) => !TABLE_LINE.test(line)) + 1;
    const isTable = lines.length - start >= 2;
    return (isTable ? lines : lines.slice(0, start)).join("\n");
  }

  const whole = text
    .replace(HALF_MARK, "")
    .replace(HALF_LINK, (link, label: string, at: number) =>
      endsInCode(text.slice(0, at)) ? link : label,
    )
    .replace(GROWING_MARKER, "");
  return remend(whole, OPTIONS);
}
