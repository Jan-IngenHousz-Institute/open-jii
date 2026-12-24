import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { ApiErrorDetail } from "./api-error-detail";

describe("ApiErrorDetail", () => {
  it("shows a reason code's sentence as text", () => {
    render(
      <ApiErrorDetail
        error={{
          kind: "reason",
          code: "UNIT_MISMATCH",
          text: "The unit reports another serial.",
        }}
      />,
    );

    expect(screen.getByText("The unit reports another serial.")).not.toHaveClass("font-mono");
  });

  it("shows the sentence for a call that got no answer as text", () => {
    render(
      <ApiErrorDetail error={{ kind: "unreachable", text: "openJII could not be reached." }} />,
    );

    expect(screen.getByText("openJII could not be reached.")).not.toHaveClass("font-mono");
  });

  it("shows a raw server message in monospace", () => {
    render(<ApiErrorDetail error={{ kind: "message", text: "Request failed with status 500" }} />);

    expect(screen.getByText("Request failed with status 500")).toHaveClass("font-mono");
  });
});
