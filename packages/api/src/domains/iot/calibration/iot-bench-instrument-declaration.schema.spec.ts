import { describe, expect, it } from "vitest";

import {
  zBenchInstrumentDeclarationContent,
  zBenchInstrumentDeclarationRevisionPathParam,
  zCreateBenchInstrumentDeclarationBody,
  zUpdateBenchInstrumentDeclarationInput,
} from "./iot-bench-instrument-declaration.schema.ts";

// A bench supply the platform has no class for, declared from what it answers.
const lampSupply = {
  name: "Rigol lamp supply",
  identityCommand: "*IDN?",
  identityText: "RIGOL",
  baudRate: 9600,
  lineEnding: "crlf",
  setpoints: [
    {
      name: "current_a",
      unit: "A",
      command: "CURR {value}",
      min: 0,
      max: 6.6,
      decimals: 3,
    },
  ],
  readings: [
    {
      name: "current_out",
      unit: "A",
      command: "MEAS:CURR?",
      pattern: "^([-+0-9.eE]+)$",
    },
  ],
  isReference: false,
  safeCommand: "OUTP OFF",
};

function issues(value: unknown): string[] {
  const result = zBenchInstrumentDeclarationContent.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe("zBenchInstrumentDeclarationContent", () => {
  it("accepts a supply with one setpoint and one reading", () => {
    expect(issues(lampSupply)).toEqual([]);
  });

  it("accepts a reference that only reads, and a source that only sets", () => {
    expect(issues({ ...lampSupply, isReference: true, setpoints: [] })).toEqual([]);
    expect(issues({ ...lampSupply, readings: [] })).toEqual([]);
  });

  it("refuses a reference that reads nothing", () => {
    expect(issues({ ...lampSupply, isReference: true, readings: [] })).toEqual([
      "A reference needs at least one reading",
    ]);
  });

  it("refuses an instrument with neither a setpoint nor a reading", () => {
    expect(issues({ ...lampSupply, setpoints: [], readings: [] })).toEqual([
      "An instrument needs at least one setpoint or reading",
    ]);
  });

  it.each([
    ["an empty name", { name: " " }],
    ["a name over 100 characters", { name: "x".repeat(101) }],
    ["an empty identity command", { identityCommand: "" }],
    ["an identity command over 200 characters", { identityCommand: "x".repeat(201) }],
    // A blank handshake would match every reply.
    ["a blank identity text", { identityText: "  " }],
    ["an identity text over 64 characters", { identityText: "x".repeat(65) }],
    ["a baud rate the serial stack does not offer", { baudRate: 14400 }],
    ["a line ending other than lf, crlf or cr", { lineEnding: "\r\n" }],
    ["an empty safe command", { safeCommand: "" }],
    ["a missing safe command", { safeCommand: undefined }],
    ["no word on whether it is a reference", { isReference: undefined }],
  ])("refuses %s", (_label, change) => {
    expect(issues({ ...lampSupply, ...change })).not.toEqual([]);
  });

  // Each would send a second command under one name, ended by the pasted break.
  it.each([
    ["identity command", { identityCommand: "*IDN?\nOUTP ON" }],
    ["safe command", { safeCommand: "OUTP OFF\r\nCURR 0" }],
    [
      "setpoint command",
      { setpoints: [{ ...lampSupply.setpoints[0], command: "CURR {value}\nOUTP ON" }] },
    ],
    [
      "reading command",
      { readings: [{ ...lampSupply.readings[0], command: "MEAS:CURR?\rMEAS:VOLT?" }] },
    ],
  ])("refuses a line break inside the %s", (_label, change) => {
    expect(issues({ ...lampSupply, ...change })).toEqual([
      "A command must be one line; the line ending is added to it",
    ]);
  });

  // The reply is cut at its first break before the handshake is looked for, so a text
  // with a break inside could never match.
  it("refuses a line break inside the identity text", () => {
    expect(issues({ ...lampSupply, identityText: "RIGOL\r\nDP711" })).toEqual([
      "The identity text must be one line",
    ]);
  });

  it("still trims the line ending a command was pasted with", () => {
    const parsed = zBenchInstrumentDeclarationContent.parse({
      ...lampSupply,
      safeCommand: "OUTP OFF\r\n",
    });

    expect(parsed.safeCommand).toBe("OUTP OFF");
  });

  it.each([1200, 9600, 115200, 921600])("accepts %d baud", (baudRate) => {
    expect(issues({ ...lampSupply, baudRate })).toEqual([]);
  });

  describe("setpoints", () => {
    const withSetpoint = (change: object) => ({
      ...lampSupply,
      setpoints: [{ ...lampSupply.setpoints[0], ...change }],
    });

    it.each([
      ["no placeholder", "CURR 1"],
      ["the placeholder twice", "CURR {value} {value}"],
    ])("refuses a command template with %s", (_label, command) => {
      expect(issues(withSetpoint({ command }))).toEqual([
        "The command must hold {value} exactly once",
      ]);
    });

    it("refuses a minimum that is not below the maximum", () => {
      expect(issues(withSetpoint({ min: 5, max: 5 }))).toEqual([
        "The minimum must be below the maximum",
      ]);
    });

    it.each([
      ["an infinite maximum", { max: Number.POSITIVE_INFINITY }],
      ["a minimum that is not a number", { min: Number.NaN }],
      ["seven decimals", { decimals: 7 }],
      ["negative decimals", { decimals: -1 }],
      ["fractional decimals", { decimals: 1.5 }],
      ["a name that is not an identifier", { name: "Current A" }],
      ["an empty unit", { unit: "" }],
    ])("refuses %s", (_label, change) => {
      expect(issues(withSetpoint(change))).not.toEqual([]);
    });

    it("refuses a ninth setpoint", () => {
      const setpoints = Array.from({ length: 9 }, (_, index) => ({
        ...lampSupply.setpoints[0],
        name: `channel_${index}`,
      }));

      expect(issues({ ...lampSupply, setpoints })).not.toEqual([]);
    });
  });

  describe("readings", () => {
    const withReading = (change: object) => ({
      ...lampSupply,
      readings: [{ ...lampSupply.readings[0], ...change }],
    });

    it("refuses a pattern that does not compile", () => {
      expect(issues(withReading({ pattern: "([0-9" }))).toEqual([
        "The pattern is not a valid regular expression",
      ]);
    });

    it.each([
      ["no capture group", "[0-9.]+"],
      ["two capture groups", "([0-9]+)\\.([0-9]+)"],
      ["a group in each alternative", "(a)|(b)"],
    ])("refuses a pattern with %s", (_label, pattern) => {
      expect(issues(withReading({ pattern }))).toEqual([
        "The pattern must have exactly one capture group, around the number",
      ]);
    });

    it("counts a named group, and not a non-capturing one", () => {
      expect(issues(withReading({ pattern: "(?:CURR )?(?<amps>[0-9.]+)" }))).toEqual([]);
    });

    // Without the compile check first, the appended alternative would turn a trailing
    // backslash into an escaped bar and count a broken pattern as valid.
    it("refuses a pattern ending in a lone backslash", () => {
      expect(issues(withReading({ pattern: "([0-9]+)\\" }))).toEqual([
        "The pattern is not a valid regular expression",
      ]);
    });

    it("refuses a ninth reading", () => {
      const readings = Array.from({ length: 9 }, (_, index) => ({
        ...lampSupply.readings[0],
        name: `channel_${index}`,
      }));

      expect(issues({ ...lampSupply, readings })).not.toEqual([]);
    });
  });

  it("refuses a name used by both a setpoint and a reading", () => {
    const readings = [{ ...lampSupply.readings[0], name: "current_a" }];

    expect(issues({ ...lampSupply, readings })).toEqual([
      '"current_a" names more than one setpoint or reading',
    ]);
  });

  it("refuses a name used by two readings", () => {
    const readings = [lampSupply.readings[0], lampSupply.readings[0]];

    expect(issues({ ...lampSupply, readings })).toEqual([
      '"current_out" names more than one setpoint or reading',
    ]);
  });
});

describe("the request schemas", () => {
  it("applies the declaration's rules to a create body", () => {
    const result = zCreateBenchInstrumentDeclarationBody.safeParse({
      ...lampSupply,
      setpoints: [],
      readings: [],
    });

    expect(result.success).toBe(false);
  });

  it("applies the declaration's rules to an update", () => {
    const result = zUpdateBenchInstrumentDeclarationInput.safeParse({
      ...lampSupply,
      declarationId: "6f2b3c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b",
      readings: [{ ...lampSupply.readings[0], name: "current_a" }],
    });

    expect(result.success).toBe(false);
  });

  it("reads a revision number from the path", () => {
    const result = zBenchInstrumentDeclarationRevisionPathParam.parse({
      declarationId: "6f2b3c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b",
      revision: "2",
    });

    expect(result.revision).toBe(2);
  });
});
