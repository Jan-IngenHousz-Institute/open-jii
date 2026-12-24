import { crc32 } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BenchModel } from "./bench-model.ts";
import { MultispeqConsole } from "./multispeq-console.ts";
import type { MultispeqConsoleOptions } from "./multispeq-console.ts";

/** The SPAD printed on each card panel, and how the unit truly reads them. */
const PANELS = new Map([
  [2, 4.6],
  [3, 11.9],
  [4, 19.4],
  [6, 27.8],
  [7, 35.2],
  [8, 41.7],
  [9, 48.3],
  [10, 55.6],
  [11, 62.4],
  [12, 70.1],
]);
const TRUTH = { offset: -40, scale: 85 };
const BLANK_PANEL_SPAD = 48.3;

/** The phone's two SPAD protocols, as the seeded calibration declares them. */
const AUTO_BLANK = [
  {
    _protocol_set_: [
      {
        label: "gain",
        auto_blank: [
          [2, 2, 3, 100, 10000],
          [6, 6, 1, 100, 10000],
          [3, 3, 3, 100, 10000],
        ],
      },
    ],
  },
];
const SPAD = [
  { _protocol_set_: [{ label: "spad", spad: [[2, 3, 6], [-1]], protocol_repeats: 1 }] },
];

function unitWithCards(options?: MultispeqConsoleOptions) {
  const bench = new BenchModel(19);
  const panel = bench.ledPanel(new Map(), 0);
  const cards = bench.chlorophyllCards(PANELS, TRUTH, 1e-4);
  const unit = new MultispeqConsole(
    "multispeq",
    panel,
    { deviceId: 0x1a2b3c4d, batteryPercent: 87 },
    cards,
    options,
  );
  return { cards, unit };
}

/** Runs a protocol and returns its JSON, checking the CRC and newline it closes on. */
function measure(unit: MultispeqConsole, protocol: unknown): string {
  const reply = answer(unit, `${JSON.stringify(protocol)}\r\n`);
  const json = reply.slice(0, -9);
  expect(reply.slice(-9)).toBe(`${crc32(json).toString(16).toUpperCase().padStart(8, "0")}\n`);
  return json;
}

/** The numbers of a printed array, found by its key. */
function numbersAfter(json: string, key: string): number[] {
  const match = new RegExp(`"${key}":\\[([^\\]]*)\\]`).exec(json);
  if (match === null) {
    throw new Error(`No "${key}" array in ${json}`);
  }
  return match[1].split(",").map(Number);
}

/** The two absorbance entries, 655 nm then 950 nm, as [sample, blank, offset, absorbance, light, detector, wavelength]. */
function absorbanceOf(json: string): number[][] {
  const match = /"absorbance":\[\[([^\]]*)\],\[([^\]]*)\]\]/.exec(json);
  if (match === null) {
    throw new Error(`No absorbance in ${json}`);
  }
  return [match[1], match[2]].map((entry) => entry.split(",").map(Number));
}

function unitOnBench(options?: MultispeqConsoleOptions) {
  const panel = new BenchModel(19).ledPanel(
    new Map([[1, { channel: 3, slope: 0.12, intercept: -6 }]]),
    0,
  );
  const unit = new MultispeqConsole(
    "multispeq",
    panel,
    { deviceId: 0x1a2b3c4d, batteryPercent: 87 },
    undefined,
    options,
  );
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
    expect(() => answer(unit, '[{"protocol_id":1}]\r\n')).toThrow(/one protocol set/);
  });
});

describe("MultispeqConsole's SPAD calibration", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stores each SPAD coefficient in silence, as a float, and prints it to three decimals", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_spad_scale+85.1235+\r\n")).toBe("");
    expect(answer(unit, "set_spad_offset+-40+\r\n")).toBe("");
    expect(answer(unit, "set_spad_yint+-1.0729+\r\n")).toBe("");

    // 85.1235 held as a float is 85.12349..., which prints as 85.123.
    expect(JSON.parse(answer(unit, "print_memory+"))).toMatchObject({
      spad_scale: 85.123,
      spad_offset: -40,
      spad_yint: -1.073,
    });
  });

  it("waits for a setter's value as long as it takes, and holds an empty one as NaN, printed -1", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_spad_offset+")).toBe("");
    expect(answer(unit, "-30+\r\n")).toBe("");
    expect(answer(unit, "set_spad_yint++\r\n")).toBe("");

    expect(JSON.parse(answer(unit, "print_memory+"))).toMatchObject({
      spad_offset: -30,
      spad_yint: -1,
    });
  });

  it("stamps a calibration slot with the clock in silence, and says error for a slot it lacks", () => {
    const now = new Date("2026-12-21T12:00:00Z");
    vi.useFakeTimers({ now });
    const { unit } = unitOnBench();

    expect(answer(unit, "setCalTime+5+\r\n")).toBe("");
    expect(answer(unit, "setCalTime+7+\r\n")).toBe("error");

    expect(JSON.parse(answer(unit, "print_memory+"))).toMatchObject({
      calTimes: [0, 0, 0, 0, 0, now.getTime() / 1000, 0, 0],
    });
  });

  it("prints its memory as JSON that ends on the brace, with no newline and no CRC", () => {
    const { unit } = unitOnBench();

    const reply = answer(unit, "print_memory\r\n");

    expect(reply.endsWith("}")).toBe(true);
    expect(JSON.parse(reply)).toMatchObject({
      device_name: "MultispeQ",
      device_version: "2",
      device_id: "1a:2b:3c:4d",
      firmware: 3.211,
      spad_scale: 70,
      spad_offset: 0,
      spad_yint: 0,
      par_tweak: 1,
    });
    expect(reply.indexOf('"spad_scale"')).toBeGreaterThan(reply.indexOf('"closed_position"'));
    expect(reply.indexOf('"spad_yint"')).toBeLessThan(reply.indexOf('"blink_mode"'));
  });

  it("prints a memory nobody wrote with bare nan where the firmware does not mask it", () => {
    const { unit } = unitOnBench({ isMemoryErased: true });

    const reply = answer(unit, "print_memory\r\n");

    expect(reply).toContain('"detector_offsets":[nan,nan,nan,nan],"par_tweak":1.000}');
    expect(() => void JSON.parse(reply)).toThrow(SyntaxError);
    expect(JSON.parse(reply.replaceAll("nan", "null"))).toMatchObject({
      calTimes: [-1, -1, -1, -1, -1, -1, -1, 0],
      light_slope_all: [-1],
      spad_scale: -1,
      spad_offset: -1,
      spad_yint: -1,
    });
  });

  it("reads spad as a bare nan until the coefficients of an erased unit are written", () => {
    const { cards, unit } = unitWithCards({ isMemoryErased: true });
    cards.clamp(9);
    measure(unit, AUTO_BLANK);
    cards.clamp(4);

    expect(measure(unit, SPAD)).toContain('"spad":[nan,-1.000,-1.000,-1.000]');

    answer(unit, "set_spad_scale+85+set_spad_offset+-40+set_spad_yint+48.3+\r\n");
    expect(numbersAfter(measure(unit, SPAD), "spad")[0]).toBeCloseTo(19.4, 1);
  });

  it("sets each LED's gain on the clamped panel with auto_blank, and closes on a CRC", () => {
    const { cards, unit } = unitWithCards();
    cards.clamp(9);

    const json = measure(unit, AUTO_BLANK);

    expect(JSON.parse(json)).toMatchObject({
      device_id: "1a:2b:3c:4d",
      device_battery: 87,
      device_firmware: 3.211,
      sample: [
        {
          ri: [1, 0],
          protocol_id: "",
          set: [
            {
              label: "gain",
              auto_blank: [
                [2, 2, 3, 100, expect.any(Number), expect.any(Number)],
                [6, 6, 1, 100, expect.any(Number), expect.any(Number)],
                [3, 3, 3, 100, expect.any(Number), expect.any(Number)],
              ],
              data_raw: [],
            },
          ],
        },
      ],
    });
    // The setting one fine step below the one that passed the target, and what it read.
    const red = numbersAfter(json, "auto_blank");
    expect(red[4]).toBeLessThan(0);
    expect(red[5]).toBeGreaterThan(10_000 / 1.07 ** 2);
    expect(red[5]).toBeLessThan(10_000);
  });

  it("refuses spad before auto_blank has stored a blank", () => {
    const { cards, unit } = unitWithCards();
    cards.clamp(4);

    expect(() => answer(unit, `${JSON.stringify(SPAD)}\r\n`)).toThrow(/run auto_blank first/);
  });

  it("reads every panel so the true coefficients map its absorbance back to the SPAD printed on it", () => {
    const { cards, unit } = unitWithCards();
    cards.clamp(9);
    measure(unit, AUTO_BLANK);

    for (const [panel, spad] of PANELS) {
      cards.clamp(panel);
      const [red = [], nir = []] = absorbanceOf(measure(unit, SPAD));
      const [v655 = 0, r655 = 0] = red;
      const [v950 = 0, r950 = 0] = nir;

      const da =
        Math.log10(r655 - TRUTH.offset) -
        Math.log10(v655 - TRUTH.offset) -
        (Math.log10(r950) - Math.log10(v950));
      expect(TRUTH.scale * da + BLANK_PANEL_SPAD, `panel ${panel}`).toBeCloseTo(spad, 1);
    }
  });

  it("answers spad from the coefficients it holds, so a written calibration reads each panel right", () => {
    const { cards, unit } = unitWithCards();
    cards.clamp(9);
    measure(unit, AUTO_BLANK);
    answer(unit, "set_spad_scale+85+set_spad_offset+-40+set_spad_yint+48.3+\r\n");

    cards.clamp(4);
    const json = measure(unit, SPAD);

    const [spad = 0, ...held] = numbersAfter(json, "spad");
    expect(spad).toBeCloseTo(19.4, 1);
    expect(held).toEqual([85, -40, 48.3]);
    expect(absorbanceOf(json)[0]?.[2]).toBe(-40);
  });

  it("fails loudly on a protocol when no cards are in the clamp", () => {
    const { unit } = unitOnBench();

    expect(() => answer(unit, `${JSON.stringify(SPAD)}\r\n`)).toThrow(/no chlorophyll cards/);
  });
});
