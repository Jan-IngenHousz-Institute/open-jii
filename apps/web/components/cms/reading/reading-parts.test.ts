import type { TopLevelBlock } from "@contentful/rich-text-types";
import { describe, expect, it } from "vitest";

import { readDocument } from "./read-document";
import { readParts } from "./reading-parts";

const words = (value: string, ...marks: string[]) => ({
  nodeType: "text",
  value,
  marks: marks.map((type) => ({ type })),
  data: {},
});
const block = (nodeType: string, ...content: object[]) =>
  ({ nodeType, data: {}, content }) as unknown as TopLevelBlock;
const paragraph = (value: string, ...marks: string[]) => block("paragraph", words(value, ...marks));
const link = (value: string, uri: string) => ({
  nodeType: "hyperlink",
  data: { uri },
  content: [words(value)],
});
const code = (value: string) => paragraph(value, "code");
const name = (value: string) => block("heading-6", words(value));
const media = (title: string, contentType = "image/png") =>
  ({ ...block("embedded-entry-block"), data: { image: { title, contentType } } }) as TopLevelBlock;
const picture = media("Picture");
const video = media("Video", "video/mp4");
const parts = (...blocks: TopLevelBlock[]) =>
  readParts(blocks, ({ nodeType, data }) =>
    String(nodeType) === "embedded-entry-block" ? (data as never) : null,
  );
const kinds = (...blocks: TopLevelBlock[]) => parts(...blocks).map(({ kind }) => kind);

describe("code", () => {
  it("reads a paragraph that is all code, and only that", () => {
    expect(parts(code("a\n  b"))).toMatchObject([
      { kind: "code", samples: [{ name: null, code: "a\n  b", hint: null }] },
    ]);
    expect(kinds(block("paragraph", words("Use "), words("a", "code")))).toEqual(["text"]);
  });

  it("puts named blocks in a row into one part, each with its hint", () => {
    const [first, ...others] = parts(
      name("Claude"),
      code("claude"),
      paragraph("In one folder.", "italic"),
      name("Codex"),
      code("codex"),
      paragraph("Then sign in."),
    );
    expect(first).toMatchObject({
      kind: "code",
      samples: [
        {
          name: "Claude",
          code: "claude",
          hint: { content: [{ value: "In one folder.", marks: [] }] },
        },
        { name: "Codex", code: "codex", hint: null },
      ],
    });
    expect(others.map(({ kind }) => kind)).toEqual(["text"]);
  });

  it("joins lines that were pasted as paragraphs, with the empty ones between them", () => {
    expect(parts(code("a"), code("b"), paragraph(""), code("c"))).toMatchObject([
      { samples: [{ code: "a\nb\n\nc" }] },
    ]);
  });

  it("makes what gets copied plain", () => {
    expect(parts(code("\u201ca\u201d\u00a0\u2018b\u2019 \u200b\n"))).toMatchObject([
      { samples: [{ code: "\"a\" 'b'" }] },
    ]);
  });

  it("keeps its names out of the headings", () => {
    const { document, sections } = readDocument({
      nodeType: "document",
      data: {},
      content: [
        block("heading-4", words("Connect")),
        name("Claude"),
        code("claude"),
        name("After that"),
        paragraph("Sign in."),
      ],
    } as never);
    expect(sections.map(({ title }) => title)).toEqual(["Connect"]);
    expect(document.content.map(({ nodeType }) => nodeType)).toEqual([
      "heading-2",
      "heading-6",
      "paragraph",
      "heading-3",
      "paragraph",
    ]);
  });
});

describe("questions", () => {
  it("reads the question, the calls, the answer with its table, and the links", () => {
    const table = block("table");
    const [part, ...others] = parts(
      block(
        "blockquote",
        paragraph("Which group was \u201cwarmer\u201d?", "bold"),
        paragraph("Use experiment\u00a07.", "italic"),
        code("list_tables 5 tables\nread_rows"),
        paragraph("The drought group."),
        block("paragraph", words(""), link("Open the table", "https://openjii.org/t"), words("")),
      ),
      table,
      table,
    );
    expect(part).toMatchObject({
      kind: "question",
      question: {
        context: "Use experiment\u00a07.",
        copied: 'Which group was "warmer"?\n\nUse experiment 7.',
        calls: [
          { name: "list_tables", result: "5 tables" },
          { name: "read_rows", result: "" },
        ],
        answer: [{ nodeType: "paragraph" }, { nodeType: "table" }],
        links: [{ title: "Open the table" }],
      },
    });
    expect(others.map(({ kind }) => kind)).toEqual(["text"]);
  });

  it("leaves other quotes alone", () => {
    const quote = block("blockquote", block("paragraph", words("Bold", "bold"), words(" start")));
    expect(kinds(quote)).toEqual(["text"]);
    expect(kinds(block("blockquote", paragraph("Plain")))).toEqual(["text"]);
  });
});

describe("links and pictures", () => {
  it("reads a paragraph that is one link, with the line below it", () => {
    expect(
      parts(
        block("paragraph", words(""), link("Guide", "https://docs"), words("\nAll steps")),
        block("paragraph", link("Data", "/data")),
        block("paragraph", link("open-jii:\nThe platform", "https://github.com")),
      ),
    ).toEqual([
      {
        kind: "links",
        links: [
          { uri: "https://docs", title: "Guide", description: "All steps" },
          { uri: "/data", title: "Data", description: "" },
          { uri: "https://github.com", title: "open-jii:", description: "The platform" },
        ],
      },
    ]);
  });

  it.each([
    ["words before it", [words("See "), link("Guide", "/a")]],
    ["words after it", [link("Guide", "/a"), words(" explains it")]],
    ["two links", [link("[1]", "/a"), words(" "), link("[2]", "/b")]],
  ])("leaves a paragraph with %s in the text", (_name, content) => {
    expect(kinds(block("paragraph", ...content))).toEqual(["text"]);
  });

  it("puts pictures in a row together, and each video on its own", () => {
    const counts = parts(picture, picture, paragraph("Text"), picture, video, video, picture).map(
      (part) => (part.kind === "media" ? part.media.length : part.kind),
    );
    expect(counts).toEqual([2, "text", 1, 1, 1, 1]);
  });

  it("reads a light and a dark version as one picture", () => {
    const [part, ...others] = parts(media("Data tab (light)"), media("Data tab (Dark)"), picture);
    expect(others).toEqual([]);
    expect(part).toMatchObject({
      media: [
        { entry: { image: { title: "Data tab (light)" } }, dark: { image: {} } },
        { dark: null },
      ],
    });
    expect(parts(media("Data tab (light)"), media("Approval (dark)"))).toMatchObject([
      { media: [{ dark: null }, { dark: null }] },
    ]);
  });

  it("takes an italic line below a picture as its caption", () => {
    expect(parts(picture, paragraph("The Data tab.", "italic"), paragraph("Text"))).toMatchObject([
      { kind: "media", caption: { content: [{ value: "The Data tab.", marks: [] }] } },
      { kind: "text" },
    ]);
  });
});
