import { renderPublic, serverMarkup } from "@/test/public-site";
import { screen, userEvent, within } from "@/test/test-utils";
import type { Document } from "@contentful/rich-text-types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReadingText } from "./reading-text";
import type { ReadingLinks } from "./reading-text";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const text = (value: string, ...marks: string[]) => ({
  nodeType: "text",
  value,
  marks: marks.map((type) => ({ type })),
  data: {},
});
const node = (nodeType: string, content: unknown[], data = {}) => ({ nodeType, data, content });
const paragraph = (...content: unknown[]) => node("paragraph", content);
const link = (value: string, uri: string) => node("hyperlink", [text(value)], { uri });
const code = (name: string, value: string) => [
  node("heading-6", [text(name)]),
  paragraph(text(value, "code")),
];
const table = (...rows: string[][]) =>
  node(
    "table",
    rows.map((cells, index) =>
      node(
        "table-row",
        cells.map((cell) =>
          node(index === 0 ? "table-header-cell" : "table-cell", [paragraph(text(cell))]),
        ),
      ),
    ),
  );
const embedded = (id: string) => node("embedded-entry-block", [], { target: { sys: { id } } });
const picture = (id: string, title: string, contentType = "image/png") => ({
  sys: { id },
  caption: null,
  image: {
    sys: { id },
    title,
    description: `Alt of ${title}`,
    url: `https://images.ctfassets.net/${id}`,
    width: contentType.startsWith("image") ? 600 : null,
    height: contentType.startsWith("image") ? 900 : null,
    contentType,
  },
});

const reading = (content: unknown[], block: unknown[] = []) => (
  <ReadingText
    document={node("document", content) as unknown as Document}
    links={{ entries: { block } } as unknown as ReadingLinks}
    locale="en-US"
    isArticle
  />
);

const copied = vi.fn();
beforeEach(() => {
  copied.mockReset().mockResolvedValue(undefined);
});
const user = () => {
  const events = userEvent.setup();
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(copied);
  return events;
};

describe("code in a text", () => {
  it("shows the same step for several apps as tabs, which the arrow keys change", async () => {
    const events = user();
    renderPublic(
      reading([
        ...code("Claude Code", "claude mcp add\nclaude mcp login"),
        ...code("Codex CLI", "codex mcp add"),
      ]),
    );
    const tabs = within(screen.getByRole("tablist", { name: "Versions of this code" }));
    expect(tabs.getAllByRole("tab").map(({ textContent }) => textContent)).toEqual([
      "Claude Code",
      "Codex CLI",
    ]);
    await events.click(screen.getByRole("button", { name: "Copy Claude Code" }));
    expect(copied).toHaveBeenLastCalledWith("claude mcp add\nclaude mcp login");
    expect(screen.getByRole("status")).toHaveTextContent("Copied");

    await events.click(tabs.getByRole("tab", { name: "Claude Code" }));
    await events.keyboard("{ArrowRight}");
    expect(tabs.getByRole("tab", { name: "Codex CLI" })).toHaveAttribute("aria-selected", "true");
    expect(tabs.getByRole("tab", { name: "Codex CLI" })).toHaveFocus();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await events.click(screen.getByRole("button", { name: "Copy Codex CLI" }));
    expect(copied).toHaveBeenLastCalledWith("codex mcp add");
  });

  it("says so when the browser does not let it copy", async () => {
    const events = user();
    copied.mockRejectedValue(new Error("denied"));
    renderPublic(reading([paragraph(text("pnpm dev", "code"))]));
    await events.click(screen.getByRole("button", { name: "Copy the code" }));
    expect(screen.getByRole("status")).toHaveTextContent("Copying did not work");
  });

  it("has all of the code in the page before any script runs", () => {
    const page = serverMarkup(reading([...code("One", "first"), ...code("Two", "second")]));
    expect([...page.querySelectorAll("pre")].map((pre) => pre.textContent)).toEqual([
      "first",
      "second",
    ]);
  });
});

describe("a question to an assistant", () => {
  it("shows the question, the calls and the answer, and copies the question with its context", async () => {
    const events = user();
    renderPublic(
      reading([
        node("blockquote", [
          paragraph(text("Which group’s leaves were “warmer”?", "bold")),
          paragraph(text("Use experiment\u00a07.", "italic")),
          paragraph(text("read_rows 947 rows\nlist_tables 5 tables", "code")),
          paragraph(text("The drought group.")),
          paragraph(link("Open the table", "/platform")),
        ]),
        table(["Day", "Median"], ["21 July", "−3.7 °C"]),
      ]),
    );
    const question = within(screen.getByRole("group", { name: "Question" }));
    expect(question.getByText("The drought group.")).toBeInTheDocument();
    expect(question.getByRole("table")).toHaveTextContent("−3.7 °C");
    expect(
      within(question.getByRole("list", { name: "What the assistant asked openJII for" }))
        .getAllByRole("listitem")
        .map(({ textContent }) => textContent),
    ).toEqual(["read_rows947 rows", "list_tables5 tables"]);
    expect(question.getByRole("link", { name: "Open the table" })).toHaveAttribute(
      "href",
      "/en-US/platform",
    );
    await events.click(question.getByRole("button", { name: "Copy this question" }));
    expect(copied).toHaveBeenCalledWith(
      'Which group\'s leaves were "warmer"?\n\nUse experiment 7.',
    );
  });

  it("leaves any other quote a quote", () => {
    renderPublic(reading([node("blockquote", [paragraph(text("Light is food."))])]));
    expect(screen.getByRole("blockquote")).toHaveTextContent("Light is food.");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("links and pictures", () => {
  it("makes a row of a paragraph that is one link", () => {
    renderPublic(
      reading([
        paragraph(text("Text.")),
        paragraph(link("Connect an assistant", "https://docs.openjii.org/x"), text("\nAll steps")),
      ]),
    );
    expect(screen.getByRole("link", { name: "Connect an assistant All steps" })).toHaveAttribute(
      "href",
      "https://docs.openjii.org/x",
    );
  });

  it.each([
    ["tel:+31201234567", "tel:+31201234567"],
    ["mailto:openjii@jii.org", "mailto:openjii@jii.org"],
    ["#your-rights", "#your-rights"],
    ["javascript:alert(1)", null],
    ["ftp://example.org/file", null],
  ])("keeps a paragraph that is only a link to %s", (uri, href) => {
    renderPublic(
      reading([
        paragraph(link("Contact us", uri), text("\nOn weekdays")),
        paragraph(text("Or "), link("this way", uri)),
      ]),
    );
    expect(screen.getByText("Contact us")).toBeInTheDocument();
    expect(screen.getByText("On weekdays")).toBeInTheDocument();
    expect(screen.queryAllByRole("link").map((node) => node.getAttribute("href"))).toEqual(
      href ? [href, href] : [],
    );
  });

  it("keeps all words of a link below a question to an assistant", () => {
    renderPublic(
      reading([
        node("blockquote", [
          paragraph(text("Which plots?", "bold")),
          paragraph(link("Call us", "ftp://example.org"), text("\nOn weekdays")),
        ]),
      ]),
    );
    expect(screen.getByText("Call us")).toBeInTheDocument();
    expect(screen.getByText("On weekdays")).toBeInTheDocument();
  });

  it("takes a light and a dark version for one picture, and the italics below for its caption", () => {
    renderPublic(
      reading(
        [embedded("l"), embedded("d"), paragraph(text("The Data tab.", "italic"))],
        [picture("l", "Data tab (light)"), picture("d", "Data tab (dark)")],
      ),
    );
    const figure = screen.getByRole("figure");
    expect(within(figure).getByAltText("Alt of Data tab (light)")).toHaveClass("dark:hidden");
    expect(within(figure).getByAltText("Alt of Data tab (dark)")).toHaveClass(
      "hidden",
      "dark:block",
    );
    expect(figure).toHaveTextContent("The Data tab.");
  });

  it("never shows a picture wider than its original", () => {
    renderPublic(reading([embedded("p")], [picture("p", "Phone")]));
    expect(screen.getByRole("figure").style.maxWidth).toContain("600px");
  });

  it("keeps a video of its own between two pictures", () => {
    renderPublic(
      reading(
        [embedded("a"), embedded("v"), embedded("b")],
        [picture("a", "A"), picture("v", "Clip", "video/webm"), picture("b", "B")],
      ),
    );
    expect(screen.getAllByRole("figure")).toHaveLength(3);
    expect(screen.getByTitle("Clip")).toHaveAttribute("src", "https://images.ctfassets.net/v#t=1");
  });
});
