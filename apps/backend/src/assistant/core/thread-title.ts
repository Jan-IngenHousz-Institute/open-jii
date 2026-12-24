const TITLE_LENGTH = 80;

/** The question's first line, cut after a whole word. */
export function threadTitle(question: string): string {
  const [line] = question.trim().split(/\r?\n/, 1);
  if (line.length <= TITLE_LENGTH) return line;

  const cut = line.slice(0, TITLE_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  const title = lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
  return `${title.toWellFormed().trimEnd()}…`;
}
