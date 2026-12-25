import { describe, expect, it } from "vitest";

import { MAX_INPUT_ROWS, parseBulkBatch } from "./bulk-register-parse";

const NONE = new Set<string>();

describe("parseBulkBatch", () => {
  it("splits serial and name on comma, semicolon, or tab", () => {
    const batch = parseBulkBatch("S-1, North gate\nS-2;South gate\nS-3\tEast gate\nS-4", NONE);

    expect(batch.ready).toEqual([
      { serialNumber: "S-1", name: "North gate" },
      { serialNumber: "S-2", name: "South gate" },
      { serialNumber: "S-3", name: "East gate" },
      { serialNumber: "S-4" },
    ]);
  });

  it("classifies every line instead of failing the batch on one bad row", () => {
    const batch = parseBulkBatch("S-1\nnot a serial!!\nS-1\nS-2", new Set(["S-2"]));

    expect(batch.rows.map((row) => row.status)).toEqual([
      "ready",
      "invalid",
      "duplicate",
      "registered",
    ]);
    expect(batch.counts).toEqual({ ready: 1, invalid: 1, duplicate: 1, registered: 1 });
    // Only the ready row travels; the rest stay visible but excluded.
    expect(batch.ready).toEqual([{ serialNumber: "S-1" }]);
  });

  it("reads another spelling of a registered or already pasted serial as the same serial", () => {
    const batch = parseBulkBatch(
      "a4cf12aa93b0\nAA:BB:CC:00:00:01\naabbcc000001",
      new Set(["A4:CF:12:AA:93:B0"]),
    );

    expect(batch.rows.map((row) => row.status)).toEqual(["registered", "ready", "duplicate"]);
  });

  // An Ambit prints its address in one byte order on boot and in the other over INFO.
  it("reads an Ambit's address in either byte order as one serial", () => {
    const pasted = "ef:cd:ab:18:85:34\nA0:B1:C2:D3:E4:F5\nf5e4d3c2b1a0";
    const registered = new Set(["34:85:18:AB:CD:EF"]);

    const ambits = parseBulkBatch(pasted, registered, "ambit");
    const miniPars = parseBulkBatch(pasted, registered, "minipar");

    expect(ambits.rows.map((row) => row.status)).toEqual(["registered", "ready", "duplicate"]);
    expect(miniPars.counts.ready).toBe(3);
  });

  // Four bytes are never a registration key, so a MultispeQ line needs the full address.
  it("marks a MultispeQ line without a full Bluetooth address invalid", () => {
    const batch = parseBulkBatch("A0:B1:C2:D3:E4:F5\naa:bb:cc:dd\nMSQ-0001", NONE, "multispeq");

    expect(batch.rows.map((row) => row.status)).toEqual(["ready", "invalid", "invalid"]);
    expect(batch.ready).toEqual([{ serialNumber: "A0:B1:C2:D3:E4:F5" }]);
  });

  it("leaves another family's four-byte serial ready", () => {
    expect(parseBulkBatch("aa:bb:cc:dd", NONE, "ambyte").counts.ready).toBe(1);
  });

  it("skips blank lines and trims whitespace", () => {
    const batch = parseBulkBatch("\n  S-1  \n\n", NONE);

    expect(batch.rows).toHaveLength(1);
    expect(batch.ready).toEqual([{ serialNumber: "S-1" }]);
  });

  it("stops parsing past the line cap and flags the overflow", () => {
    const text = Array.from({ length: MAX_INPUT_ROWS + 1 }, (_, i) => `S-${String(i)}`).join("\n");

    const batch = parseBulkBatch(text, new Set());

    expect(batch.rows).toHaveLength(MAX_INPUT_ROWS);
    expect(batch.overLineLimit).toBe(true);
    expect(parseBulkBatch("S-1", new Set()).overLineLimit).toBe(false);
  });
});
