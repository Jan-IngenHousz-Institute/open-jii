import { describe, expect, it } from "vitest";

import { BenchModel } from "./bench-model.ts";
import { MultispeqConsole } from "./multispeq-console.ts";

function unitOnBench() {
  const panel = new BenchModel(19).ledPanel(
    new Map([[1, { channel: 3, slope: 0.12, intercept: -6 }]]),
    0,
  );
  const unit = new MultispeqConsole("multispeq", panel, {
    deviceId: 0x1a2b3c4d,
    batteryPercent: 87,
  });
  return { panel, unit };
}

/** Everything the unit prints in reply, whenever it prints it. */
function answer(unit: MultispeqConsole, text: string): string {
  return unit
    .receive(text)
    .map((segment) => segment.text)
    .join("");
}

describe("MultispeqConsole", () => {
  it("answers hello once the line has been quiet for 500 ms, as no + ends it", () => {
    const { unit } = unitOnBench();

    expect(unit.receive("hello\r\n")).toEqual([{ afterMs: 500, text: "MultispeQ Ready\n" }]);
  });

  it("answers hello at once when a + ends it", () => {
    const { unit } = unitOnBench();

    expect(unit.receive("hello+")).toEqual([{ afterMs: 0, text: "MultispeQ Ready\n" }]);
    expect(answer(unit, "1000+")).toBe("MultispeQ Ready\n");
  });

  it("answers device_info in JSON that ends on its brace, with the id as four hex bytes", () => {
    const { unit } = unitOnBench();

    const reply = answer(unit, "device_info\r\n");

    expect(reply.endsWith("}")).toBe(true);
    expect(JSON.parse(reply)).toMatchObject({
      device_name: "MultispeQ",
      device_version: "2",
      device_id: "1a:2b:3c:4d",
      device_battery: 87,
      device_firmware: 3.211,
      configuration: { "Light 1": "530nm, green, main" },
      settings: { post_update: 1788 },
    });
    expect(answer(unit, "1007+")).toBe(reply);
  });

  it("drives an LED with ledDac in silence, its arguments read up to each +", () => {
    const { panel, unit } = unitOnBench();

    expect(answer(unit, "ledDac+1+178+\r\n")).toBe("");
    expect(panel.level(1)).toBe(178);
    expect(answer(unit, "ledDac+1+")).toBe("");
    expect(answer(unit, "0+\r\n")).toBe("");
    expect(panel.level(1)).toBe(0);
  });

  it("answers an unknown command with bad command and the command", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "frobnicate\r\n")).toBe("bad command:frobnicate\n");
    expect(answer(unit, "temp+")).toBe("bad command:temp\n");
  });

  it("says nothing to the bench probes that do not start with a letter or digit", () => {
    const { unit } = unitOnBench();

    // The lamp supply's and the tool board's, the MicroPython board's, and the cancel switch.
    expect(answer(unit, "*IDN?\n")).toBe("");
    expect(answer(unit, "\x01")).toBe("");
    expect(answer(unit, "\x02\x04")).toBe("");
    expect(answer(unit, "-1+\r\n")).toBe("");
    expect(answer(unit, '{"command":"INFO"}\n')).toBe("");
  });

  it("answers the MiniPAR's probes as the firmware does", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "hello\n")).toBe("MultispeQ Ready\n");
    expect(answer(unit, "get_name\n")).toBe("bad command:get_name\n");
  });

  it("cuts a long command at 48 characters, drops the 49th and reads the rest as the next", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, `${"x".repeat(60)}+`)).toBe(
      `bad command:${"x".repeat(48)}\nbad command:${"x".repeat(11)}\n`,
    );
  });

  it("fails loudly on a command the firmware knows but the simulator does not answer", () => {
    const { unit } = unitOnBench();

    expect(() => answer(unit, "battery+")).toThrow(/does not answer/);
    expect(() => answer(unit, '[{"protocol_id":1}]\r\n')).toThrow(/measurement protocols/);
  });
});
