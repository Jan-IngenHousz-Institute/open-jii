// @vitest-environment node
import React from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { RichTextRenderer } from "../rich-text-renderer";

describe("RichTextRenderer on the server", () => {
  it("should drop event handler attributes from the rendered HTML", () => {
    const html = renderToString(
      <RichTextRenderer content={'<p>Text</p><img src="x" onerror="void 0">'} />,
    );
    expect(html).toContain("<p>Text</p>");
    expect(html).not.toContain("onerror");
  });

  it("should drop markup the editor does not write from the rendered HTML", () => {
    const html = renderToString(
      <RichTextRenderer
        content={
          '<p>Intro</p><p class="ql-align-center fixed" style="position: fixed">Text</p>' +
          '<form action="https://example.com"><button>Send</button></form>'
        }
      />,
    );
    expect(html).toContain('<p class="ql-align-center">Text</p>');
    expect(html).not.toContain("<form");
    expect(html).not.toContain("position: fixed");
  });
});
