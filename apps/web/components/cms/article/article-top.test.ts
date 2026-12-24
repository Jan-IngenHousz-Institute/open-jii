import { BLOCKS } from "@contentful/rich-text-types";
import { describe, expect, it } from "vitest";

import { plainText } from "../reading/rich-text";
import { readArticleTop } from "./article-top";

const paragraph = (value: string, mark?: string) => ({
  nodeType: BLOCKS.PARAGRAPH as const,
  data: {},
  content: [{ nodeType: "text" as const, value, marks: mark ? [{ type: mark }] : [], data: {} }],
});
const readWith = (hasCover: boolean, content: ReturnType<typeof paragraph>[]) => {
  const { note, caption, text } = readArticleTop(
    { nodeType: BLOCKS.DOCUMENT, data: {}, content },
    hasCover,
  );
  return [note && plainText(note), caption && plainText(caption), text.content.map(plainText)];
};
const read = (...content: ReturnType<typeof paragraph>[]) => readWith(true, content);

describe("the top of a post", () => {
  it.each(["Updated December 2026: now on Android.", "Aktualisiert im Dezember.", "Bijgewerkt."])(
    "takes %j as a note, and the next paragraph stays the first of the text",
    (note) => {
      expect(read(paragraph(note, "italic"), paragraph("Lead"))).toEqual([note, null, ["Lead"]]);
    },
  );

  it("takes a note and the caption of the cover, in any order", () => {
    const note = paragraph("Updated today.", "italic");
    const caption = paragraph("A field.", "italic");
    const top = ["Updated today.", "A field.", ["Lead"]];
    expect(read(note, paragraph(""), caption, paragraph("Lead"))).toEqual(top);
    expect(read(caption, note, paragraph("Lead"))).toEqual(top);
  });

  it("leaves the caption in the text when there is no cover to stand under", () => {
    const content = [
      paragraph("Updated today.", "italic"),
      paragraph("A field.", "italic"),
      paragraph("Lead"),
    ];
    expect(readWith(false, content)).toEqual(["Updated today.", null, ["A field.", "Lead"]]);
  });

  it("leaves a text alone that only mentions an update or is italic later on", () => {
    const content = [paragraph("Updated today."), paragraph("A thought.", "italic")];
    expect(read(...content)).toEqual([null, null, ["Updated today.", "A thought."]]);
  });
});
