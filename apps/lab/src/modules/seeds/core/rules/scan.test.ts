import { expect, it } from "vitest";

import { parseSeedScan, seedScanError } from "./scan.ts";

it("resolves seed labels and existing instrument labels to internal targets", () => {
  for (const value of [
    " s0123abyz ",
    "/l/S0123ABYZ",
    "https://lab.openjii.org/l/S0123ABYZ",
    "https://equipment.openjii.org/l/S0123ABYZ",
  ])
    expect(parseSeedScan(value, "https://lab.openjii.org")).toEqual({
      kind: "seed",
      code: "S0123ABYZ",
    });
  for (const value of [
    "amb-0001",
    "https://equipment.openjii.org/assets/AMB-0001",
    "https://lab.openjii.org/assets/AMB-0001",
    "/assets/AMB-0001",
  ])
    expect(parseSeedScan(value, "https://lab.openjii.org")).toEqual({
      kind: "instrument",
      tag: "AMB-0001",
    });
});
it("refuses unsafe or malformed URLs without navigating to supplied hosts", () => {
  for (const value of [
    "//evil.test/l/S0123ABYZ",
    "https://evil.test/l/S0123ABYZ",
    "https://example.cloudfront.net/assets/AMB-0001",
    "http://localhost:3100/assets/AMB-0001",
    "https://evil.test/assets/AMB-0001",
    "http://lab.openjii.org/l/S0123ABYZ",
    "http://equipment.openjii.org/assets/AMB-0001",
    "https://lab.openjii.org:8443/assets/AMB-0001",
    "https://lab.openjii.org.evil.test/l/S0123ABYZ",
    "https://equipment.openjii.org.evil.test/assets/AMB-0001",
    "https://user:password@lab.openjii.org/l/S0123ABYZ",
    "javascript:alert(1)",
    "https://lab.openjii.org/l/S0123ABYZ/extra",
    "https://lab.openjii.org/l/%ZZ",
    "https://lab.openjii.org/l/S0123ABYZ?next=evil",
    "S0123ABUY",
    "",
    "https://equipment.openjii.org/assets/AMB-0001/extra",
  ])
    expect(parseSeedScan(value, "https://lab.openjii.org")).toBeNull();
});

it("keeps dev labels separate from production and legacy instrument URLs", () => {
  const dev = "https://lab.dev.openjii.org";
  const prod = "https://lab.openjii.org";
  for (const path of ["/l/S0123ABYZ", "/assets/AMB-0001"]) {
    expect(parseSeedScan(dev + path, dev)).toEqual(parseSeedScan(path, prod));
    expect(parseSeedScan(dev + path, prod)).toBeNull();
    expect(parseSeedScan(prod + path, dev)).toBeNull();
    expect(seedScanError(prod + path, dev)).toBe("This label belongs to the production Lab.");
    expect(seedScanError(dev + path, prod)).toBe("This label belongs to the dev Lab.");
    expect(parseSeedScan("https://equipment.openjii.org" + path, dev)).toBeNull();
  }
});
