import {
  zValidateProtocolJson,
  zValidateWorkbookDraft,
} from "@repo/api/domains/agent-change/draft.schema";

import { checkDraftLimits } from "./draft-limits";

describe("draft work limits", () => {
  it("allows 64 nested containers and stops deep input before recursive parsing", () => {
    let code: unknown = null;
    for (let i = 0; i < 64; i++) code = [code];
    expect(checkDraftLimits("code", code)).toBeUndefined();
    for (let i = 0; i < 5_000; i++) code = { nested: code };
    const protocol = zValidateProtocolJson.parse({ family: "multispeq", code });
    const workbook = zValidateWorkbookDraft.parse({ cells: [code] });
    expect(checkDraftLimits("code", protocol.code)?.diagnostics[0].code).toBe("draft-too-large");
    expect(checkDraftLimits("cells", workbook.cells)?.diagnostics[0].code).toBe("draft-too-large");
  });

  it("counts text in keys and values in UTF-8 bytes", () => {
    const text = "é".repeat(524_288);
    expect(checkDraftLimits("cells", [text])).toBeUndefined();
    expect(checkDraftLimits("code", [{ x: text }])?.diagnostics[0].message).toContain("1 MiB");
  });

  it("counts protocol sets across all groups and accepts arrays at the limit", () => {
    const group = { _protocol_set_: Array<null>(1000).fill(null) };
    expect(checkDraftLimits("code", [group, group])?.diagnostics[0].message).toContain(
      "protocol sets",
    );
    expect(checkDraftLimits("code", Array<null>(2000).fill(null))).toBeUndefined();
    expect(checkDraftLimits("cells", Array<null>(2000).fill(null))).toBeUndefined();
  });
});
