import { BLOCKS, INLINES, MARKS } from "@contentful/rich-text-types";
import type { Block, Document, Inline, Text } from "@contentful/rich-text-types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { fillPlaceholders, fillRichText, unknownPlaceholders } from "./fill-placeholders";

const run = (value: string, bold = false): Text => ({
  nodeType: "text",
  value,
  marks: bold ? [{ type: MARKS.BOLD }] : [],
  data: {},
});
const block = (nodeType: BLOCKS, ...content: (Block | Inline | Text)[]) => ({
  nodeType,
  data: {},
  content,
});
const paragraph = (...content: (Inline | Text)[]) => block(BLOCKS.PARAGRAPH, ...content);
const link = (value: string): Inline => ({
  nodeType: INLINES.HYPERLINK,
  data: { uri: "/plots" },
  content: [run(value)],
});
const documentOf = (...content: Block[]) =>
  ({ nodeType: BLOCKS.DOCUMENT, data: {}, content }) as Document;
/** The text of each top-level block, its runs apart. */
const runsOf = (document: Document) => {
  const values = (node: Block | Inline | Text): string[] =>
    "value" in node ? [node.value] : (node.content as Block[]).flatMap(values);
  return document.content.map((node) => values(node));
};

afterEach(() => vi.unstubAllGlobals());

describe("fillPlaceholders", () => {
  it("fills known names in the page's language", () => {
    expect(fillPlaceholders("It is {flashYield}, or {flashYieldPercent}%.", "en-US")).toBe(
      "It is 0.53, or 53%.",
    );
    expect(fillPlaceholders("Es sind {flashYield}.", "de-DE")).toBe("Es sind 0,53.");
  });

  it("returns text without placeholders as it is, and nothing for an empty field", () => {
    expect(fillPlaceholders("Measure. Share.", "en-US")).toBe("Measure. Share.");
    expect(fillPlaceholders(null, "en-US")).toBe("");
    expect(fillPlaceholders(undefined, "en-US")).toBe("");
  });

  it.each([
    ["an unknown name", "The yield was {yeild}."],
    ["a name every object has", "The yield was {toString}."],
    ["an empty name", "The yield was {}."],
    ["a missing brace", "The yield was {flashYield."],
    ["a second brace", "The yield was {{flashYield}}."],
  ])("leaves out the sentence with %s and keeps its neighbours", (_case, sentence) => {
    const filled = fillPlaceholders(`We flashed a leaf. ${sentence} It was {flashDate}.`, "en-US");
    expect(filled).toBe("We flashed a leaf. It was 28 September 2026.");
  });

  it("starts a sentence at a placeholder", () => {
    expect(fillPlaceholders("{nope} went wrong. {flashYield} is right.", "en-US")).toBe(
      "0.53 is right.",
    );
  });

  it("leaves out the paragraph where the browser cannot split sentences", () => {
    vi.stubGlobal("Intl", {
      NumberFormat: Intl.NumberFormat,
      DateTimeFormat: Intl.DateTimeFormat,
    });
    expect(fillPlaceholders("It is {flashYield}. Yes.", "en-US")).toBe("It is 0.53. Yes.");
    expect(fillPlaceholders("It is {nope}. Yes.", "en-US")).toBe("");
  });
});

describe("fillRichText", () => {
  it("fills a placeholder that is half bold, in the run where it starts", () => {
    const text = documentOf(paragraph(run("It is {flash"), run("Yield} today", true), run(".")));
    const filled = fillRichText(text, "en-US");
    expect(runsOf(filled)).toEqual([["It is 0.53", " today", "."]]);
    expect((filled.content[0] as Block).content[1]).toMatchObject({
      marks: [{ type: MARKS.BOLD }],
    });
  });

  it("leaves out a sentence with a half bold unknown placeholder", () => {
    const text = documentOf(
      paragraph(run("First. It is {fla"), run("shy} now. ", true), run("Last.")),
    );
    expect(runsOf(fillRichText(text, "en-US"))).toEqual([["First. ", "", "Last."]]);
  });

  it("drops a link whose sentence is left out, and fills one whose sentence stays", () => {
    const dropped = documentOf(paragraph(run("Kept. "), link("See {nope}")));
    expect(runsOf(fillRichText(dropped, "en-US"))).toEqual([["Kept. "]]);
    const kept = documentOf(paragraph(run("Read "), link("about {flashYield}"), run(".")));
    expect(runsOf(fillRichText(kept, "en-US"))).toEqual([["Read ", "about 0.53", "."]]);
  });

  it("drops paragraphs, list items and lists it empties", () => {
    const list = (...items: string[]) =>
      block(BLOCKS.UL_LIST, ...items.map((item) => block(BLOCKS.LIST_ITEM, paragraph(run(item)))));
    const text = documentOf(
      paragraph(run("Only {nope}.")),
      list("Good {weekDays}", "Bad {nope}"),
      list("Bad {nope}"),
    );
    expect(runsOf(fillRichText(text, "en-US"))).toEqual([["Good eight"]]);
  });

  it("does not change the document it is given", () => {
    const text = documentOf(paragraph(run("It is {flashYield}.")));
    const before = structuredClone(text);
    fillRichText(text, "en-US");
    expect(text).toEqual(before);
  });
});

describe("unknownPlaceholders", () => {
  it("names what cannot be filled", () => {
    expect(unknownPlaceholders("{flashYield} and {nope}")).toEqual(["{nope}"]);
    expect(unknownPlaceholders("A stray { here")).toEqual(["A stray { here"]);
    expect(unknownPlaceholders(documentOf(paragraph(run("Half {no"), run("pe}", true))))).toEqual([
      "{nope}",
    ]);
    expect(unknownPlaceholders(documentOf(paragraph(run("Fine {weekDays}"))))).toEqual([]);
  });
});
