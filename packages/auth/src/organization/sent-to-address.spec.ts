import { describe, expect, it } from "vitest";

import { withSentToAddresses } from "./sent-to-address";

describe("withSentToAddresses", () => {
  const moved = { id: "inv-1", email: "amara@wur.nl", status: "pending" };
  const untouched = { id: "inv-2", email: "lukas@wur.nl", status: "rejected" };

  it("shows a moved invitation at the address it was sent to, and leaves the rest", () => {
    expect(
      withSentToAddresses([moved, untouched], new Map([["inv-1", "amara@knust.edu.gh"]])),
    ).toEqual([{ ...moved, email: "amara@knust.edu.gh" }, untouched]);
  });

  it("never passes on the stored column itself", () => {
    const [row] = withSentToAddresses(
      [{ ...moved, invitedEmail: "amara@knust.edu.gh" }],
      new Map([["inv-1", "amara@knust.edu.gh"]]),
    );

    expect(row).not.toHaveProperty("invitedEmail");
    expect(JSON.stringify(row)).not.toContain("amara@wur.nl");
  });
});
