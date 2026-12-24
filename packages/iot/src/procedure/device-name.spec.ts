import { describe, expect, it, vi } from "vitest";

import { AMBIT_NAME_MAX_LENGTH } from "../driver/ambit/commands.ts";
import { AmbitDriver } from "../driver/ambit/driver.ts";
import { MINIPAR_NAME_MAX_LENGTH } from "../driver/minipar/commands.ts";
import { MiniParDriver } from "../driver/minipar/driver.ts";
import { MultispeqDriver } from "../driver/multispeq/driver.ts";
import { DEVICE_NAME_MAX_LENGTH, bindDeviceName, deviceNameIssue } from "./device-name.ts";

describe("DEVICE_NAME_MAX_LENGTH", () => {
  // set_name keeps one character fewer than it reads on an Ambit, and fills a 20-byte
  // buffer with its terminator on a MiniPAR.
  it("holds each family's firmware limit", () => {
    expect(DEVICE_NAME_MAX_LENGTH).toEqual({ ambit: 14, minipar: 19 });
  });
});

describe("deviceNameIssue", () => {
  it.each([
    ["ambit", AMBIT_NAME_MAX_LENGTH],
    ["minipar", MINIPAR_NAME_MAX_LENGTH],
  ])("takes a name at the %s limit and refuses one a character over", (_family, limit) => {
    expect(deviceNameIssue("A".repeat(limit), limit)).toBeNull();
    expect(deviceNameIssue("A".repeat(limit + 1), limit)).toBe("tooLong");
  });

  it("takes a name with a space inside it", () => {
    expect(deviceNameIssue("Ambit 07", AMBIT_NAME_MAX_LENGTH)).toBeNull();
  });

  it.each([
    ["no name", null, "missing"],
    ["an empty name", "", "missing"],
    ["a line feed", "Ambit\n07", "lineBreak"],
    ["a carriage return", "Ambit\r07", "lineBreak"],
    ["a tab", "Ambit\t07", "notPrintable"],
    ["a letter outside ASCII", "Ambit é", "notPrintable"],
    ["a comma", "Ambit,07", "comma"],
    ["a leading space", " Ambit 07", "edgeSpace"],
    ["a trailing space", "Ambit 07 ", "edgeSpace"],
  ])("names the rule broken by %s", (_case, name, rule) => {
    expect(deviceNameIssue(name, MINIPAR_NAME_MAX_LENGTH)).toBe(rule);
  });
});

describe("bindDeviceName", () => {
  it("gives each named family its own limit", () => {
    expect(bindDeviceName(new AmbitDriver())?.maxLength).toBe(AMBIT_NAME_MAX_LENGTH);
    expect(bindDeviceName(new MiniParDriver())?.maxLength).toBe(MINIPAR_NAME_MAX_LENGTH);
  });

  it("binds nothing for a family that takes no name", () => {
    expect(bindDeviceName(new MultispeqDriver())).toBeUndefined();
  });

  // Only the name before the write: a record named like the default still reads back whole.
  it("takes a MiniPAR still holding the firmware's default as having no name before the write", async () => {
    const driver = new MiniParDriver();
    vi.spyOn(driver, "readName").mockResolvedValue("NoName");
    const naming = bindDeviceName(driver);

    expect(await naming?.currentName()).toBeUndefined();
    expect(await naming?.readName()).toBe("NoName");
  });
});
