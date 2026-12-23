type TokenKind = "name" | "key" | "text" | "comment";

export interface Token {
  value: string;
  kind: TokenKind | null;
}

const DOUBLE_QUOTED = '"(?:[^"\\\\\\n]|\\\\.)*"';
const SINGLE_QUOTED = "'(?:[^'\\\\\\n]|\\\\.)*'";
const NUMBER = "-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b";
const PYTHON_WORDS =
  "and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield";

/** What to look for, in the order in which it wins. Each group is one kind. */
const JSON_PATTERN: [RegExp, TokenKind[]] = [
  new RegExp(
    `(${DOUBLE_QUOTED})(?=\\s*:)|(${DOUBLE_QUOTED})|(${NUMBER}|\\b(?:true|false|null)\\b)`,
    "g",
  ),
  ["key", "text", "name"],
];
const PYTHON_PATTERN: [RegExp, TokenKind[]] = [
  new RegExp(
    `(#[^\\n]*)|("""[^]*?"""|'''[^]*?'''|${DOUBLE_QUOTED}|${SINGLE_QUOTED})|(\\b(?:${PYTHON_WORDS})\\b)|(${NUMBER})`,
    "g",
  ),
  ["comment", "text", "key", "name"],
];

function byPattern(code: string, [pattern, kinds]: [RegExp, TokenKind[]]) {
  const tokens: Token[] = [];
  let end = 0;
  for (const match of code.matchAll(pattern)) {
    if (match.index > end) tokens.push({ value: code.slice(end, match.index), kind: null });
    const group = match.slice(1).findIndex((value: string | undefined) => value !== undefined);
    tokens.push({ value: match[0], kind: kinds[group] });
    end = match.index + match[0].length;
  }
  if (end < code.length) tokens.push({ value: code.slice(end), kind: null });
  return tokens;
}

/** Names the command that starts a line or follows a pipe, and marks addresses and quoted words. */
function shell(code: string) {
  let isCommandNext = true;
  const words = code.match(/\s+|#[^\n]*|"(?:[^"\\]|\\[^])*"|'[^']*'|[^\s"']+|["']/g) ?? [];
  return words.map((value, index): Token => {
    if (/^\s/.test(value)) {
      if (value.includes("\n") && words[index - 1] !== "\\") isCommandNext = true;
      return { value, kind: null };
    }
    if (value.startsWith("#")) return { value, kind: "comment" };
    if (/^(?:["']|https?:\/\/)/.test(value)) {
      isCommandNext = false;
      return { value, kind: "text" };
    }
    if (/^(?:\||\|\||&&|;)$/.test(value)) {
      isCommandNext = true;
      return { value, kind: null };
    }
    // `NAME=value` stands before the command it is for.
    if (!isCommandNext || /^\w+=/.test(value)) return { value, kind: null };
    isCommandNext = false;
    return { value, kind: "name" };
  });
}

const IS_PYTHON =
  /^\s*(?:import \w|from [\w.]+ import |def \w+\(|class \w+[(:]|(?:for|if|while|with) .+:\s*$|[\w.]+ = |print\()/m;

/** Colors for the three languages of our posts. The parts together are always the whole code. */
export function highlight(code: string): Token[] {
  if (/^\s*[[{]/.test(code)) return byPattern(code, JSON_PATTERN);
  return IS_PYTHON.test(code) ? byPattern(code, PYTHON_PATTERN) : shell(code);
}
