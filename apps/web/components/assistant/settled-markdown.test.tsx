import { render } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { AssistantMarkdown } from "./assistant-markdown";
import { settledMarkdown } from "./settled-markdown";

const ANSWER = `Line B keeps the **highest** value, *by far*, at \`light = 1000\`.

## What was read

1. The measurements of [this experiment](/platform/experiments/1)
2. The ~~old~~ new protocol, 5 * 3 readings, values[0] in [0.2, 0.6] and snake_case_names
   - with a **nested _emphasis_** item

| Line | Phi2 |
| --- | ---: |
| Wild type | 0.33 |
| Line B | **0.41** |

> Treat it as a first sign.

\`\`\`python
def npq(fm, fmp):
    return fm / fmp - 1  # **not** bold
\`\`\`

That is all.`;

function drawn(text: string) {
  const { container, unmount } = render(<AssistantMarkdown text={text} />);
  const words = container.textContent.replace(/\s+/g, " ").trim();
  unmount();
  return words;
}

describe("settledMarkdown", () => {
  it("only ever adds to what is on screen while an answer arrives", () => {
    // Whether a bracket begins a link shows only after its text, so the brackets may come and go.
    const drawnText = (text: string) => drawn(text).replace(/[[\]]/g, "");
    const whole = drawnText(ANSWER);
    let previous = "";
    for (let end = 1; end <= ANSWER.length; end += 1) {
      const now = drawnText(settledMarkdown(ANSWER.slice(0, end)));
      expect(
        whole.startsWith(now),
        `after ${JSON.stringify(ANSWER.slice(end - 20, end))}: ${now.slice(-40)}`,
      ).toBe(true);
      expect(now.length).toBeGreaterThanOrEqual(previous.length);
      previous = now;
    }
    expect(previous).toBe(whole);
  });

  it.each(["Read values[0] and [0.2, 0.6] from", "Then:\n\n    values[0] = [1, 2]\n    x"])(
    "keeps the brackets that are no link in %j",
    (text) => {
      expect(settledMarkdown(text)).toBe(text);
    },
  );

  it.each([
    ["an open emphasis", "It is **bold and", "It is **bold and**"],
    ["an emphasis that is half closed", "It is **bold*", "It is **bold**"],
    ["an emphasis within another", "It is **bold and *both", "It is **bold and *both***"],
    ["open code", "Run `light = 1", "Run `light = 1`"],
    ["a call in open code", "Use `table[0](x", "Use `table[0](x`"],
    ["a call in code that is closed", "Use `table[0](x`", "Use `table[0](x`"],
    ["a half link after code", "Use `x` or [the protocol](/plat", "Use `x` or the protocol"],
    ["a product, which is no emphasis", "5 * 3 = 15", "5 * 3 = 15"],
    ["a half link", "See [the protocol](/plat", "See the protocol"],
    ["a half image", "See ![a leaf](https://ot", "See a leaf"],
    ["a half source mark", "It is 0.41 【1", "It is 0.41"],
    ["a bare list marker", "Lines:\n-", "Lines:"],
    ["a table without its header", "Lines:\n| Line | Ph", "Lines:"],
    ["a table row that is not over", "| A |\n| --- |\n| 1 |\n| 2", "| A |\n| --- |\n| 1 |"],
    ["code with markers in it", "```\n**a", "```\n**a"],
    ["a half closing fence", "```\na\n``", "```\na"],
  ])("settles %s", (_, text, settled) => {
    expect(settledMarkdown(text)).toBe(settled);
  });
});
