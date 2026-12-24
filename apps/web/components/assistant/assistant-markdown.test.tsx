import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { AssistantMarkdown, platformPath } from "./assistant-markdown";

const { origin, host } = window.location;

describe("AssistantMarkdown", () => {
  it("draws nothing that could load or lead to another site", () => {
    const { container } = render(
      <AssistantMarkdown
        text={[
          "![a leaf](https://evil.example/leaf.png?d=secret)",
          "[the paper](https://evil.example/?d=secret)",
          "https://evil.example/bare",
          "<https://evil.example/angle>",
          "[ref][1]",
          '<img src="https://evil.example/raw.png" onerror="alert(1)">',
          "<script>fetch('https://evil.example')</script>",
          '<iframe src="https://evil.example"></iframe><style>@import "https://evil.example"</style>',
          "[run](javascript:alert(1))",
          "[1]: https://evil.example/reference",
        ].join("\n\n")}
      />,
    );

    expect(
      container.querySelector("a, img, script, iframe, style, link, [src], [href]"),
    ).toBeNull();
    expect(container).toHaveTextContent("a leaf (https://evil.example/leaf.png?d=secret)");
    expect(container).toHaveTextContent("the paper (https://evil.example/?d=secret)");
    expect(container).toHaveTextContent("ref (https://evil.example/reference)");
    // A bare address is its own name and shows once.
    expect(container.textContent.match(/evil\.example\/bare/g)).toHaveLength(1);
  });

  it("keeps the tilde of an approximate value", () => {
    const { container } = render(
      <AssistantMarkdown text="~400 ppm and 20~25 °C, not ~~300 ppm~~" />,
    );

    expect(container).toHaveTextContent("~400 ppm and 20~25 °C, not 300 ppm");
    expect(container.querySelectorAll("del")).toHaveLength(1);
  });

  it("links to a page of openJII", () => {
    render(<AssistantMarkdown text="Open [your protocol](/platform/protocols/1#code)." />);

    expect(screen.getByRole("link", { name: "your protocol" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/[a-z]{2}(-[A-Z]{2})?\/platform\/protocols\/1#code$/),
    );
  });

  it.each([
    ["/platform", "/en-US/platform"],
    ["/platform/experiments/1?tab=data", "/en-US/platform/experiments/1?tab=data"],
    ["/de-DE/platform/macros", "/de-DE/platform/macros"],
    [`${origin}/platform/macros`, "/en-US/platform/macros"],
  ])("takes %s for a page of openJII", (href, path) => {
    expect(platformPath(href, "en-US")).toBe(path);
  });

  it.each([
    "//other.site/platform",
    "\\\\other.site\\platform",
    "https://other.site/platform",
    "/platform/../api/v1/users",
    "/platform/%2e%2e/api/v1/users",
    "/platform\\..\\api",
    `${window.location.protocol}//someone@${host}/platform`,
    `${window.location.protocol}//someone:word@${host}/platform`,
    `${window.location.protocol}//${host}.other.site/platform`,
    "/platformer",
    "/api/auth/sign-out",
    "/fr-FR/platform",
    "javascript:alert(1)//platform",
    "",
  ])("takes %s for an address elsewhere", (href) => {
    expect(platformPath(href, "en-US")).toBeNull();
  });
});
