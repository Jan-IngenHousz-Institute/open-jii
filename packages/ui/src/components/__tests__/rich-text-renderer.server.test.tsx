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
});
