import { createFlashAction } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { GroupBenchFlashLatestRow } from "./group-bench-flash-latest-row";
import { GroupBenchFlashResultRow } from "./group-bench-flash-result-row";

const NAME = "Leaf spectrometer, greenhouse 3, bench 12";

describe("a member's row in the bench results", () => {
  it.each([
    [
      "its outcome in the run",
      <GroupBenchFlashResultRow
        key="result"
        label={NAME}
        row={{ kind: "succeeded", version: "1.4.0" }}
        isNotOnUnit={false}
        onChooseAgain={() => undefined}
      />,
    ],
    [
      "its latest action",
      <GroupBenchFlashLatestRow key="latest" label={NAME} action={createFlashAction()} />,
    ],
  ])("gives the name the row's width on a narrow screen, over %s", (_, row) => {
    render(<ul>{row}</ul>);

    const name = screen.getByText(NAME);
    expect(name).toHaveClass("max-sm:basis-full", "break-words", "sm:truncate");
    expect(name).not.toHaveClass("truncate");
    expect(name.parentElement).toHaveClass("max-sm:flex-wrap");
  });
});
