export interface FigureCaption {
  name: string;
  url: string;
}

export const CAPTION_PADDING = 8;
export const CAPTION_FONT_SIZE = 12;
export const CAPTION_LINE_HEIGHT = 16;
export const CAPTION_FONT_FAMILY = "sans-serif";

export function getCaptionLines(
  context: CanvasRenderingContext2D,
  caption: FigureCaption,
  width: number,
  scale = 1,
): string[] {
  context.font = `${CAPTION_FONT_SIZE * scale}px ${CAPTION_FONT_FAMILY}`;
  const maxWidth = width - CAPTION_PADDING * 2 * scale;
  const words = `${caption.name} · ${caption.url}`.trim().split(/\s+/);
  const lines: string[] = [];
  let line = "";

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }

    if (line) lines.push(line);
    line = "";
    for (const character of word) {
      if (line && context.measureText(line + character).width > maxWidth) {
        lines.push(line);
        line = "";
      }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export function getCaptionHeight(lines: string[]): number {
  return CAPTION_PADDING * 2 + lines.length * CAPTION_LINE_HEIGHT;
}
