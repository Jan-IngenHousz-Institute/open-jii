import type { Document } from "@contentful/rich-text-types";
import { describe, expect, it } from "vitest";

import { readDocument } from "./read-document";

const block = (nodeType: string, value: string, ...marks: string[]) => ({
  nodeType,
  data: {},
  content: [{ nodeType: "text", value, marks: marks.map((type) => ({ type })), data: {} }],
});
const text = (...content: object[]) => ({ nodeType: "document", data: {}, content }) as Document;
const outline = (document: Document) =>
  document.content.map(({ nodeType, data }) => [nodeType, data]);

describe("readDocument", () => {
  it("starts the headings at the second level, whichever levels an editor picked", () => {
    const { document, sections } = readDocument(
      text(
        block("heading-4", "Who we are "),
        block("paragraph", "A non-profit institute."),
        block("heading-6", "Address"),
      ),
    );
    expect(outline(document)).toEqual([
      ["heading-2", { id: "who-we-are" }],
      ["paragraph", {}],
      ["heading-3", { id: "address" }],
    ]);
    expect(sections).toEqual([{ id: "who-we-are", title: "Who we are" }]);
  });

  it("starts one level deeper inside a question", () => {
    const { document } = readDocument(text(block("heading-6", "Bugs")), 3);
    expect(outline(document)).toEqual([["heading-3", { id: "bugs" }]]);
  });

  it("reads numbered bold lines as headings where a text has no others", () => {
    const { document, sections } = readDocument(
      text(
        block("paragraph", "Terms of Use", "bold"),
        block("paragraph", "1. Definitions", "bold"),
        block("paragraph", "2. Purpose", "bold"),
        block("paragraph", "Ownership", "bold"),
        block("paragraph", "3. Notices", "bold"),
        block("paragraph", "3. of these are plain text"),
      ),
    );
    expect(document.content.map(({ nodeType }) => nodeType)).toEqual([
      "paragraph",
      "heading-2",
      "heading-2",
      "heading-3",
      "heading-2",
      "paragraph",
    ]);
    expect(sections.map(({ id }) => id)).toEqual(["1-definitions", "2-purpose", "3-notices"]);
  });

  it("leaves a few bold lines alone", () => {
    const { sections } = readDocument(
      text(block("paragraph", "1. First", "bold"), block("paragraph", "2. Second", "bold")),
    );
    expect(sections).toEqual([]);
  });

  it("gives two headings with the same words two addresses", () => {
    const { sections } = readDocument(
      text(block("heading-2", "Über uns"), block("heading-2", "Über uns"), block("heading-2", "?")),
    );
    expect(sections.map(({ id }) => id)).toEqual(["uber-uns", "uber-uns-2", "section"]);
  });

  it("drops the empty lines used as spacing", () => {
    const { document } = readDocument(text(block("paragraph", " "), block("heading-2", "")));
    expect(document.content).toEqual([]);
  });
});
