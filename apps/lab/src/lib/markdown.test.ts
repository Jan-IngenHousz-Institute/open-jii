import { renderToStaticMarkup } from "react-dom/server";
import { jsx } from "react/jsx-runtime";
import { describe, expect, it } from "vitest";

import { Markdown, parseMarkdown } from "./markdown.tsx";

describe("repository Markdown", () => {
  it("separates flat YAML metadata from the body, including CRLF input", () => {
    expect(
      parseMarkdown(
        '---\r\ntitle: "Privacy: equipment"\r\nversion: "1"\r\n---\r\n\r\n## Contact\r\n',
      ),
    ).toEqual({
      data: { title: "Privacy: equipment", version: "1" },
      content: "\r\n## Contact\r\n",
    });
    expect(parseMarkdown("## No metadata")).toEqual({
      data: {},
      content: "## No metadata",
    });
  });
  it("rejects structured and non-string metadata instead of rendering it silently", () => {
    expect(() => parseMarkdown("---\nversion: 1\n---\nBody")).toThrow("must be a string");
    expect(() => parseMarkdown("---\ntitle: [one, two]\n---\nBody")).toThrow("must be a string");
  });
  it("renders GFM tables within a scrolling container", () => {
    const html = renderToStaticMarkup(
      jsx(Markdown, {
        children:
          "| Cookie | Lifetime |\n| --- | --- |\n| session | 7 days |\n\n| Cookie | Lifetime |\n| --- | --- |\n| local | 1 day |",
      }),
    );
    expect(html).toContain('<section aria-label="Table 1" tabindex="0"');
    expect(html).toContain('<section aria-label="Table 2" tabindex="0"');
    expect(html).toContain("<td>7 days</td>");
  });
  it("does not execute raw HTML or javascript links", () => {
    const html = renderToStaticMarkup(
      jsx(Markdown, {
        children:
          "<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[bad](javascript:alert%281%29)\n\n[safe](/legal/privacy)",
      }),
    );
    expect(html).not.toMatch(/<script|<img|javascript:|onerror/);
    expect(html).toContain('href="/legal/privacy"');
  });
});
