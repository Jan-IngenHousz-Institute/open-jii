import { render, screen } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { CalibrationIdentityMatch } from "./calibration-identity-match";

const LINES = ["OK", "ACME,LS-100,SN0007,1.04"];

function marked() {
  return screen.queryByText(/./, { selector: "mark" })?.textContent;
}

describe("CalibrationIdentityMatch", () => {
  it("marks the matched part of the line that carries it, ignoring case as Connect does", () => {
    render(<CalibrationIdentityMatch lines={LINES} identityText=" ls-100, " />);

    expect(marked()).toBe("LS-100,");
    expect(screen.getByText(/SN0007,1.04/)).toHaveTextContent("ACME,LS-100,SN0007,1.04");
  });

  it.each(["", "  ", "LS-200"])("shows nothing for the identity text %j", (identityText) => {
    render(<CalibrationIdentityMatch lines={LINES} identityText={identityText} />);

    expect(screen.queryByText("iot.calibration.declare.identityMatch")).toBeNull();
  });
});
