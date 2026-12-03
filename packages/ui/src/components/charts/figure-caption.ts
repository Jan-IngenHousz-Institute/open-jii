export interface FigureCaption {
  name: string;
  url: string;
}

export interface FigureNotes {
  caption?: FigureCaption;
  truncationNotice?: string;
}

interface CaptionLine {
  text: string;
  fontSize: number;
}

export const CAPTION_PADDING = 8;
export const CAPTION_FONT_SIZE = 12;
export const CAPTION_LINE_HEIGHT = 16;
export const CAPTION_FONT_FAMILY = "sans-serif";

export function getCaptionLines(
  context: CanvasRenderingContext2D,
  { caption, truncationNotice }: FigureNotes,
  width: number,
  scale = 1,
): CaptionLine[] {
  context.font = `${CAPTION_FONT_SIZE * scale}px ${CAPTION_FONT_FAMILY}`;
  const maxWidth = Math.max(1, width - CAPTION_PADDING * 2 * scale);
  const lines: string[] = [];
  let line = "";

  function append(text: string, separator: string) {
    const candidate = line ? line + separator + text : text;
    if (line && context.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = text;
    } else {
      line = candidate;
    }
  }

  function appendWords(text: string) {
    for (const word of text.trim().split(/\s+/)) {
      if (context.measureText(word).width <= maxWidth) {
        append(word, " ");
        continue;
      }

      finishLine();
      for (const character of word) {
        append(character, "");
      }
    }
  }

  function finishLine() {
    if (line) lines.push(line);
    line = "";
  }

  if (caption) {
    appendWords(`${caption.name} ·`);
    const origin = caption.url.match(/^[a-z][\w+.-]*:\/\/[^/]+\/?/i)?.[0] ?? "";
    const path = caption.url.slice(origin.length);
    const segments = [origin, ...(path.match(/[^/]*\/|[^/]+$/g) ?? [])].filter(Boolean);
    segments.forEach((segment, index) => append(segment, index === 0 ? " " : ""));
    finishLine();
  }
  if (truncationNotice) {
    appendWords(truncationNotice);
    finishLine();
  }

  return lines.map((text) => ({
    text,
    fontSize: CAPTION_FONT_SIZE * Math.min(1, maxWidth / context.measureText(text).width),
  }));
}

export function getCaptionHeight(lines: CaptionLine[]): number {
  return CAPTION_PADDING * 2 + lines.length * CAPTION_LINE_HEIGHT;
}
