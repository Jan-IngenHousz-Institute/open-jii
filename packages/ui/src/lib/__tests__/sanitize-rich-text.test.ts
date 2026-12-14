// @vitest-environment node
import { describe, expect, it } from "vitest";

import { sanitizeRichText } from "../sanitize-rich-text";

describe("sanitizeRichText", () => {
  it.each([
    ["inline formats", "<p>Hello <strong>bold</strong> <em>it</em> <u>u</u></p>"],
    ["an alignment class", '<p class="ql-align-center">Centered</p>'],
    [
      "list items with data-list",
      '<ol><li data-list="bullet">one</li><li data-list="ordered">two</li></ol>',
    ],
    [
      "a code block container",
      '<div class="ql-code-block-container" spellcheck="false"><div class="ql-code-block" data-language="plain">code</div></div>',
    ],
    [
      "a link with target and rel",
      '<p><a href="https://example.org" target="_blank" rel="noopener noreferrer">link</a></p>',
    ],
    ["a link without rel", '<a href="https://example.org" target="_blank">no rel</a>'],
    [
      "blockquotes, preformatted text and inline code",
      "<blockquote>q</blockquote><pre>pre</pre><code>c</code>",
    ],
    ["a mailto: link", '<a href="mailto:someone@example.org">mail</a>'],
    ["a tel: link", '<a href="tel:+31600000000">call</a>'],
    ["a relative link", '<a href="/docs#intro">docs</a>'],
    ["a link with a capitalised scheme", '<a href="Https://example.org">link</a>'],
  ])("keeps %s", (_name, html) => {
    expect(sanitizeRichText(html)).toBe(html);
  });

  it.each([
    [
      "drops classes that are not Quill's",
      '<p class="ql-align-center text-red-500 fixed inset-0">mixed classes</p>',
      '<p class="ql-align-center">mixed classes</p>',
    ],
    [
      "drops the class attribute when no Quill class remains",
      '<p class="text-red-500">text</p>',
      "<p>text</p>",
    ],
    [
      "drops links with a javascript: scheme",
      '<p><a href="javascript:void(0)">link</a></p>',
      "<p><a>link</a></p>",
    ],
    [
      "drops links with a javascript: scheme in mixed case",
      '<p><a href="JaVaScRiPt:void(0)">link</a></p>',
      "<p><a>link</a></p>",
    ],
    [
      "drops links whose scheme is written with a character reference",
      '<p><a href="&#106;avascript:void(0)">link</a></p>',
      "<p><a>link</a></p>",
    ],
    [
      "drops links with a data: scheme",
      '<p><a href="data:text/html;base64,PHA+PC9wPg==">link</a></p>',
      "<p><a>link</a></p>",
    ],
    ["drops event handler attributes", '<p onclick="void 0">text</p>', "<p>text</p>"],
    ["drops scripts with their content", "<p>a<script>void 0</script>b</p>", "<p>ab</p>"],
    ["drops images", '<img src="x" onerror="void 0">', ""],
    ["drops SVG with its content", "<svg><script>void 0</script></svg>", ""],
    [
      "drops MathML with its content",
      '<math><mtext><table><mglyph><style><img src="x" onerror="void 0"></style></mglyph></table></mtext></math>',
      "",
    ],
    ["drops forms and inputs", '<form><input name="attributes"></form>', ""],
    [
      "drops id, name and style attributes",
      '<p id="x" name="y" style="color:red">text</p>',
      "<p>text</p>",
    ],
    ["drops iframes", '<iframe src="https://example.org"></iframe>', ""],
    [
      "drops noscript with its content",
      '<noscript><p title="</noscript><img src="x" onerror="void 0">">',
      "",
    ],
    [
      "closes unclosed elements",
      "<p>unclosed <strong>bold",
      "<p>unclosed <strong>bold</strong></p>",
    ],
    ["drops a template inside SVG", "<svg><template>text</template></svg>", ""],
    ["drops a template inside MathML", "<math><template>text</template></math>", ""],
  ])("%s", (_name, html, expected) => {
    expect(sanitizeRichText(html)).toBe(expected);
  });

  it("keeps markup nested a hundred levels deep", () => {
    const html = `${"<span>".repeat(100)}text${"</span>".repeat(100)}`;

    expect(sanitizeRichText(html)).toBe(html);
  });

  it("drops what is nested deeper than a hundred levels", () => {
    const html = `${"<span>".repeat(101)}text${"</span>".repeat(101)}`;

    expect(sanitizeRichText(html)).toBe(`${"<span>".repeat(100)}${"</span>".repeat(100)}`);
  });

  it("handles markup nested ten thousand levels deep", () => {
    const html = `<p>kept</p>${"<span>".repeat(10_000)}text${"</span>".repeat(10_000)}`;

    expect(sanitizeRichText(html)).toBe(
      `<p>kept</p>${"<span>".repeat(100)}${"</span>".repeat(100)}`,
    );
  });
});
