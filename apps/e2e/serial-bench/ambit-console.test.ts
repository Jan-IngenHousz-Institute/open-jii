import { afterEach, describe, expect, it, vi } from "vitest";

import { AmbitConsole } from "./ambit-console.ts";
import type { AmbitConsoleOptions, AmbitTruth } from "./ambit-console.ts";
import { BenchModel } from "./bench-model.ts";
import { SerialBench } from "./serial-bench.ts";

const TRUTH: AmbitTruth = {
  mac: "A0:B1:C2:D3:E4:F5",
  parGain: 1.1893,
  darkBaseline: [120, 80, 15, 22, 9, 4],
};

/** What the LED sweep's setpoint writes, with the driver's line ending after it. */
const ledSetting = (level: number) => `arrun1,1,1,2,0,0,1,0,1,${level},1,\n,\n`;

function unitOnBench(options?: AmbitConsoleOptions) {
  const bench = new BenchModel(17);
  const unit = new AmbitConsole("ambit", bench, TRUTH, options);
  return { bench, unit };
}

/** Everything the unit prints in reply, whenever it prints it. */
function answer(unit: AmbitConsole, text: string): string {
  return unit
    .receive(text)
    .map((segment) => segment.text)
    .join("");
}

/** Binary cmd 35: the header byte, the opcode and seven zero bytes. */
const GET_SPEC_RAW = "\xa0\x23\0\0\0\0\0\0\0";

const FACTORY_SPEC_CAL = [
  "spec_offset:0.00196979009,0.0072492701,0.00319380988,0.00131465902,0.00146815297,0.00185810495,0.00176277803,0.00521703996,0.00100000005,0.00300000003",
  "spec_sens:34.9506645,65.2894821,72.697998,63.2732658,56.7371101,52.9586601,48.7067795,42.671669,5.78161812,31.5659866",
  "par_weight:40.8063011,42.1780128,69.8493652,85.8748703,61.8955879,43.7423973,51.5713806,14.7054615,-27.2525997,19.3083191",
  "par_slope:1",
  "par_intercept:0",
]
  .map((line) => `${line}\n`)
  .join("");

const TIER_THREE_STORED = 1 << 9;

/** What the seeded PAR sweep sends at each point after cmd 35, with the driver's line ending. */
const PULSE_LEDS_OFF = "set_currents,0,0,0,\n";
const SWEEP_TRACE = "arrun2,1,0,2,0,0,5,0,10,0,1,\n,\n";

/** An arrun2 dump by tag, each buffer's points as numbers. */
function traceBuffers(reply: string): Map<string, number[]> {
  expect(reply).toMatch(/^(Data:\w+,Length:\d+\t(-?\d+,)*\n)+Data sent\r\n$/);
  const lines = reply.split("\n").filter((line) => line.startsWith("Data:"));

  return new Map(
    lines.map((line): [string, number[]] => {
      const [, tag, length, points] = /^Data:(\w+),Length:(\d+)\t(.*)$/.exec(line) ?? [];
      const values = points.split(",").filter(Boolean).map(Number);
      expect(values).toHaveLength(Number(length));
      return [tag, values];
    }),
  );
}

const mean = (points: readonly number[] = []) =>
  points.reduce((sum, point) => sum + point, 0) / points.length;

/**
 * A cmd 35 reply read from the layout run_esp.cpp documents, field by field. The platform's
 * decoder is not on this branch's base, and the simulators may not import it.
 */
function decodeSpecRaw(reply: string) {
  const bytes = Uint8Array.from(reply, (byte) => byte.charCodeAt(0));
  expect(bytes).toHaveLength(82);
  expect(bytes[0]).toBe(0xa1);
  expect(bytes[81]).toBe(0xf0);

  const view = new DataView(bytes.buffer, 1, 80);
  const channels = Array.from({ length: 10 }, (_, channel) => channel);
  return {
    format: view.getUint8(0),
    atime: view.getUint8(1),
    gainLow: view.getUint8(2),
    gainHigh: view.getUint8(3),
    astep: view.getUint16(4, true),
    flags: view.getUint16(6, true),
    satMask: view.getUint16(8, true),
    clipMask: view.getUint16(10, true),
    raw: channels.map((channel) => view.getUint16(12 + 2 * channel, true)),
    chan: channels.map((channel) => view.getFloat32(32 + 4 * channel, true)),
    par: view.getFloat32(72, true),
    parTier2: view.getFloat32(76, true),
  };
}

/** The get_spec_cal lines by their labels, each value as the float the unit holds. */
function specCalValues(reply: string): Map<string, number[]> {
  const lines = reply.trimEnd().split("\n");
  return new Map(
    lines.map((line): [string, number[]] => {
      const [label, values] = line.split(":");
      return [label, values.split(",").map((value) => Math.fround(Number(value)))];
    }),
  );
}

/** run_esp.cpp's tier-2 arithmetic over a reading's raw counts, from what get_spec_cal printed. */
function firmwareParTier2(raw: readonly number[], calibration: Map<string, number[]>): number {
  const f32 = Math.fround;
  const divisor = f32(2 * f32(f32(100 * 500) * f32(2.78e-3)));
  const offsets = calibration.get("spec_offset") ?? [];
  const weights = calibration.get("par_weight") ?? [];

  return raw.reduce((tier2, count, channel) => {
    const s = Math.max(0, f32(f32(count / divisor) - offsets[channel]));
    return f32(tier2 + f32(weights[channel] * s));
  }, 0);
}

/** A get_par or PAR reply: the PAR line, then the ten channel words. */
function parReply(reply: string): { par: number; words: string[] } {
  const [parLine, wordsLine, rest] = reply.split(/\r?\n/);
  expect(reply).toMatch(/^\d+\.\d{2}\r\n(\d+,){9}\d+\n$/);
  expect(rest).toBe("");

  return { par: Number(parLine), words: wordsLine.split(",") };
}

describe("AmbitConsole", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers hello with its name, the ready sentinel and the release, whatever the line ending", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "hello\r\n")).toBe("NEW AmbitV003 Ready FW:1.4.0\r\n");
    expect(answer(unit, "hello\n")).toBe("NEW AmbitV003 Ready FW:1.4.0\r\n");
  });

  it("waits for the line's end before it answers", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "hel")).toBe("");
    expect(answer(unit, "lo\n")).toBe("NEW AmbitV003 Ready FW:1.4.0\r\n");
  });

  it("answers an unknown command as the firmware does", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "frobnicate\n")).toBe("BAD COMMAND\r\n");
    expect(answer(unit, "HELLO\n")).toBe("BAD COMMAND\r\n");
  });

  it("says nothing to a probe that does not start with a letter or digit", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "*IDN?\n")).toBe("");
    expect(answer(unit, "\n")).toBe("");
    expect(answer(unit, "hello\n")).toBe("NEW AmbitV003 Ready FW:1.4.0\r\n");
  });

  it("answers INFO in the generic JSON contract with the eFuse MAC as device_id", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, '{"command":"INFO"}\n')).toBe(
      '{"status":"success","data":{"device_name":"AmbitV003","device_type":"ambit","device_id":"A0:B1:C2:D3:E4:F5","firmware_version":"1.4.0"}}\n',
    );
  });

  it("answers a hello and the INFO behind it in one write, each on its own", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, 'hello\r\n{"command":"INFO"}\n')).toBe(
      'NEW AmbitV003 Ready FW:1.4.0\r\n{"status":"success","data":{"device_name":"AmbitV003","device_type":"ambit","device_id":"A0:B1:C2:D3:E4:F5","firmware_version":"1.4.0"}}\n',
    );
  });

  it("answers an unknown JSON command with the contract's error line", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, '{"command":"frobnicate"}\n')).toBe(
      '{"status":"error","error":"unknown_command","command":"frobnicate"}\n',
    );
  });

  it("reads get_par as the raw PAR at two decimals and ten weighted channel words", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(600);

    const { par, words } = parReply(answer(unit, "get_par\n"));

    expect(words).toHaveLength(10);
    expect(Math.abs((TRUTH.parGain * par) / 600 - 1)).toBeLessThan(0.005);
  });

  it("reads PAR through the stored PAR gain, which get_par leaves out", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(600);

    const before = parReply(answer(unit, "PAR\n")).par;
    answer(unit, `set_spec, ${TRUTH.parGain.toFixed(4)}\n`);
    const after = parReply(answer(unit, "PAR\n")).par;

    expect(Math.abs((TRUTH.parGain * before) / 600 - 1)).toBeLessThan(0.005);
    expect(Math.abs(after / 600 - 1)).toBeLessThan(0.005);
  });

  it("stores set_spec in silence and refuses a gain out of range in words", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_spec, 1.1893\n")).toBe("");
    expect(unit.stored.specCoefficient).toBe(Math.fround(1.1893));
    expect(answer(unit, "set_spec, 0.01\n")).toBe("PAR coefficient rejected\r\n");
    expect(answer(unit, "set_spec\n")).toBe("PAR coefficient rejected\r\n");
    expect(unit.stored.specCoefficient).toBe(Math.fround(1.1893));
  });

  it("reads a writer's argument on past the line's end, so a command in the same write is lost", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_spec, 1.1893\nhello\n")).toBe("");
    expect(unit.stored.specCoefficient).toBe(Math.fround(1.1893));
  });

  it("stores set_act in silence and refuses the exclusive lower bound", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_act, 0.4200\n")).toBe("");
    expect(unit.stored.actinicCoefficient).toBe(Math.fround(0.42));
    expect(answer(unit, "set_act, 0.0100\n")).toBe("Actinic coefficient rejected\r\n");
    expect(unit.stored.actinicCoefficient).toBe(Math.fround(0.42));
  });

  it("measures the dark baseline for baseline,0 after its four blocks and saves nothing", () => {
    const { unit } = unitOnBench();

    const reply = unit.receive("baseline,0\n");

    expect(reply).toEqual([{ afterMs: 2560, text: "120,80,15,22,9,4\n" }]);
    expect(unit.stored.baseline).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("saves set_baseline and refuses a vector the firmware would not store", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_baseline,120,80,15,22,9,4\n")).toBe("Baseline saved and verified\r\n");
    expect(unit.stored.baseline).toEqual([120, 80, 15, 22, 9, 4]);
    expect(answer(unit, "set_baseline,401,0,0,0,0,0\n")).toBe("Baseline rejected\r\n");
    expect(answer(unit, "set_baseline,1.5,0,0,0,0,0\n")).toBe("Baseline rejected\r\n");
    expect(answer(unit, "set_baseline,1,2,3\n")).toBe("Baseline rejected\r\n");
    expect(unit.stored.baseline).toEqual([120, 80, 15, 22, 9, 4]);
  });

  it("runs the LED setting's array, plots its one sample after the warm-up, says Done and keeps the level lit", () => {
    const { unit } = unitOnBench();

    const reply = unit.receive(ledSetting(90));

    expect(reply.map(({ text }) => text)).toEqual([
      "T:25.000,F:0.0000,S:0,R:1,Sun:0,L:0\n",
      "Done\r\n",
    ]);
    expect(reply[0]?.afterMs).toBeGreaterThan(15);
    expect(reply[0]?.afterMs).toBeLessThan(20);
    expect(reply[1]?.afterMs).toBe(0);
    expect(unit.stored.ledLevel).toBe(90);
    expect(answer(unit, "hello\n")).toBe("NEW AmbitV003 Ready FW:1.4.0\r\n");
    expect(answer(unit, ledSetting(0))).toContain("Done\r\n");
    expect(unit.stored.ledLevel).toBe(0);
  });

  it("plots N pulses over N - 1 periods, the first right after the warm-up", () => {
    const { unit } = unitOnBench();

    const reply = unit.receive("arrun1,1,1,2,0,0,3,0,2,90,1,\n");
    const delays = reply.map(({ afterMs }) => afterMs);

    expect(reply).toHaveLength(4);
    expect(delays[0]).toBeGreaterThan(15);
    expect(delays[0]).toBeLessThan(20);
    expect(delays.slice(1)).toEqual([500, 500, 0]);
  });

  it.each([1, 2, 3])(
    "drives the LED off for level %d, as the firmware does at or below 3",
    (level) => {
      const { unit } = unitOnBench();
      answer(unit, ledSetting(90));

      expect(answer(unit, ledSetting(level))).toContain("Done\r\n");
      expect(unit.stored.ledLevel).toBe(0);
      expect(answer(unit, ledSetting(4))).toContain("Done\r\n");
      expect(unit.stored.ledLevel).toBe(4);
    },
  );

  it("keeps the LED lit after the run for any persist but zero, as the firmware's bool reads it", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "arrun1,1,2,2,0,0,1,0,1,90,1,\n,\n")).toContain("Done\r\n");
    expect(unit.stored.ledLevel).toBe(90);
    expect(answer(unit, "arrun1,1,0,2,0,0,1,0,1,90,1,\n,\n")).toContain("Done\r\n");
    expect(unit.stored.ledLevel).toBe(0);
  });

  it("refuses an array run with no lines as the firmware does", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "arrun1,0,1\n")).toBe("ERROR arrun1 -2\nDone\r\n");
  });

  it("reboots into the ROM log, then the dump that carries its stored gains, baseline and MAC", () => {
    const { unit } = unitOnBench();
    answer(unit, "set_spec, 1.1893\n");
    answer(unit, "set_act, 0.4200\n");
    answer(unit, "set_baseline,120,80,15,22,9,4\n");

    const reply = unit.receive("reboot\n");
    const dump = reply.map((segment) => segment.text).join("");

    expect(reply.map(({ afterMs }) => afterMs)).toEqual([30, 250, 620]);
    expect(dump).toMatch(
      /^ESP-ROM:esp32c3-[^\n]*\n(?:.*\n)*?entry 0x[0-9a-f]+\nBOOT\r\n\d+\r\nMetadata: /,
    );
    expect(dump).toContain(
      "Calibration: Name:AmbitV003\tActinic:0.420000\tSpec:1.189300\tEmit:1.000000\tSun:1.000000\tTemp_offset:0.000000\tTemp_slope:1.000000\n",
    );
    expect(dump).toContain("Calibration: ADPD: 120\t80\t15\t22\t9\t4\n");
    expect(dump).toContain("FW: MAC:f5e4d3c2b1a0\tSize:449712\tDate:Oct  6 2026\n");
    expect(dump.endsWith("FW: 1.4.0\n")).toBe(true);
  });

  it("says nothing when its port opens, unless it is a unit that starts then", () => {
    expect(unitOnBench().unit.open()).toEqual([]);
  });

  it("starts when its port opens, deaf until its console is up, and keeps what it stored", () => {
    vi.useFakeTimers();
    const { unit } = unitOnBench({ startsOnOpen: true });
    answer(unit, "set_spec, 1.1893\n");
    answer(unit, ledSetting(120));

    const started = unit.open();
    const printed = started.map(({ text }) => text).join("");
    const startMs = started.reduce((sum, { afterMs }) => sum + afterMs, 0);
    const answeredWhileStarting = answer(unit, "hello\r\n");
    vi.advanceTimersByTime(startMs);

    expect(printed).toMatch(
      /^ESP-ROM:esp32c3-[^\n]*\nBuild:[^\n]*\nrst:0x1 \(POWERON\),boot:0xc \(SPI_FAST_FLASH_BOOT\)\nSPIWP/,
    );
    expect(printed).toContain("BOOT\r\n250000\r\nMetadata: ");
    expect(answeredWhileStarting).toBe("");
    expect(answer(unit, "hello\r\n")).toBe("NEW AmbitV003 Ready FW:1.4.0\r\n");
    expect(unit.stored).toMatchObject({ specCoefficient: Math.fround(1.1893), ledLevel: 0 });
  });

  it("prints the firmware's line for each measurement told to fail, then runs the next", () => {
    const { unit } = unitOnBench({ failingRuns: { arrun1: 1, arrun2: 1, baseline: 1 } });
    answer(unit, PULSE_LEDS_OFF);

    expect(answer(unit, ledSetting(120))).toBe("ERROR arrun1 -4\nDone\r\n");
    expect(answer(unit, SWEEP_TRACE)).toBe("ERROR arrun2 -4\n");
    expect(answer(unit, "baseline,1\n")).toBe("Baseline acquisition failed: -4\n");
    expect(unit.stored.baseline).toEqual([0, 0, 0, 0, 0, 0]);

    expect(answer(unit, ledSetting(120))).toMatch(/^T:.*\nDone\r\n$/);
    expect(answer(unit, SWEEP_TRACE)).toMatch(/Data sent\r\n$/);
    expect(answer(unit, "baseline,1\n")).toContain("Baseline saved and verified");
  });

  it.each([
    ["a plain name", "bench-3"],
    ["a name with a space", "Ambit 07"],
  ])("stores %s in silence and reports it from the next boot on", (_case, name) => {
    const { unit } = unitOnBench();

    expect(answer(unit, `set_name,${name}\n`)).toBe("");
    expect(answer(unit, "hello\n")).toBe("NEW AmbitV003 Ready FW:1.4.0\r\n");

    expect(answer(unit, "reboot\n")).toContain(`Calibration: Name:${name}\tActinic:`);
    expect(answer(unit, "hello\n")).toBe(`NEW ${name} Ready FW:1.4.0\r\n`);
    expect(answer(unit, '{"command":"INFO"}\n')).toContain(`{"device_name":"${name}",`);
  });

  it.each([
    ["ends a 15-character name on its 15th", "set_name,AmbitBench01234\n", "", "AmbitBench0123"],
    [
      "reads what follows the 15th character as a command",
      "set_name,Greenhouse PAR 7\n",
      "BAD COMMAND\r\n",
      "Greenhouse PAR",
    ],
    ["ends a name at a carriage return", "set_name,bench-3\r\n", "", "bench-3"],
  ])("refuses no name, and %s", (_case, write, reply, kept) => {
    const { unit } = unitOnBench();

    expect(answer(unit, write)).toBe(reply);

    expect(answer(unit, "reboot\n")).toContain(`Calibration: Name:${kept}\tActinic:`);
    expect(answer(unit, "hello\n")).toBe(`NEW ${kept} Ready FW:1.4.0\r\n`);
  });

  it("fails loudly on a command the firmware knows but the simulator does not answer", () => {
    const { unit } = unitOnBench();

    expect(() => answer(unit, "temp\n")).toThrow(/does not answer/);
    expect(() => answer(unit, '{"command":"get_par"}\n')).toThrow(/does not answer/);
    expect(() => answer(unit, '[{"label":"par"}]\n')).toThrow(/does not answer/);
  });

  it("prints get_spec_cal as a factory-fresh unit holds it, %.9g throughout and line feeds only", () => {
    const { unit } = unitOnBench();

    expect(unit.receive("get_spec_cal\n")).toEqual([{ afterMs: 0, text: FACTORY_SPEC_CAL }]);
  });

  it("starts from the spectral calibration its truth names, as swept", () => {
    const bench = new BenchModel(17);
    const unit = new AmbitConsole("ambit", bench, {
      ...TRUTH,
      spectralCalibration: {
        specOffset: Array.from({ length: 10 }, () => 0.002),
        specSens: Array.from({ length: 10 }, () => 50),
        parWeight: Array.from({ length: 10 }, () => 40),
        parSlope: 1.25,
        parIntercept: 7.5,
      },
    });

    expect(answer(unit, "get_spec_cal\n")).toBe(
      [
        `spec_offset:${Array.from({ length: 10 }, () => "0.00200000009").join(",")}`,
        `spec_sens:${Array.from({ length: 10 }, () => "50").join(",")}`,
        `par_weight:${Array.from({ length: 10 }, () => "40").join(",")}`,
        "par_slope:1.25",
        "par_intercept:7.5",
        "",
      ].join("\n"),
    );
    expect(decodeSpecRaw(answer(unit, GET_SPEC_RAW)).flags & TIER_THREE_STORED).toBe(
      TIER_THREE_STORED,
    );
  });

  it("saves a PAR slope and intercept, answers each with the firmware's line and prints them back", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_par_slope,1.052300\n")).toBe("PAR slope saved and verified\n");
    expect(answer(unit, "set_par_icept,-499.999000\n")).toBe("PAR intercept saved and verified\n");

    expect(answer(unit, "get_spec_cal\n")).toMatch(
      /\npar_slope:1\.05229998\npar_intercept:-499\.998993\n$/,
    );
    expect(unit.stored.spectralCalibration.parSlope).toBe(Math.fround(1.0523));
  });

  it.each([
    ["1.001953125", "1.00195312"],
    ["1.005859375", "1.00585938"],
    ["0.00001", "9.99999975e-06"],
    [" 12.3456 ", "12.3456001"],
    ["100", "100"],
  ])("prints a slope written as %j at nine significant digits as %s", (written, printed) => {
    const { unit } = unitOnBench();

    expect(answer(unit, `set_par_slope,${written}\n`)).toBe("PAR slope saved and verified\n");
    expect(answer(unit, "get_spec_cal\n")).toContain(`\npar_slope:${printed}\n`);
  });

  it("prints a negative zero intercept as C does", () => {
    const { unit } = unitOnBench();

    answer(unit, "set_par_icept,-0\n");

    expect(answer(unit, "get_spec_cal\n")).toContain("\npar_intercept:-0\n");
  });

  it.each([
    ["set_par_slope,0\n", "PAR slope rejected\r\n"],
    ["set_par_slope,-1.5\n", "PAR slope rejected\r\n"],
    ["set_par_slope,100.5\n", "PAR slope rejected\r\n"],
    ["set_par_slope,1e39\n", "PAR slope rejected\r\n"],
    ["set_par_slope,1.5x\n", "PAR slope rejected\r\n"],
    ["set_par_slope,inf\n", "PAR slope rejected\r\n"],
    ["set_par_slope\n", "PAR slope rejected\r\n"],
    ["set_par_icept,500.5\n", "PAR intercept rejected\r\n"],
    ["set_par_icept,-500.001\n", "PAR intercept rejected\r\n"],
    ["set_par_icept,nan\n", "PAR intercept rejected\r\n"],
  ])("refuses %j with the firmware's sentence and keeps what it held", (write, refusal) => {
    const { unit } = unitOnBench();

    expect(answer(unit, write)).toBe(refusal);
    expect(answer(unit, "get_spec_cal\n")).toBe(FACTORY_SPEC_CAL);
    expect(decodeSpecRaw(answer(unit, GET_SPEC_RAW)).flags & TIER_THREE_STORED).toBe(0);
  });

  it("takes a slope of exactly 100 and an intercept of exactly -500", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_par_slope,100\n")).toBe("PAR slope saved and verified\n");
    expect(answer(unit, "set_par_icept,-500\n")).toBe("PAR intercept saved and verified\n");
  });

  it("fails as many saves as it was told to with the firmware's sentence, keeping what it held", () => {
    const bench = new BenchModel(17);
    const unit = new AmbitConsole("ambit", bench, TRUTH, { failingSaves: { "PAR intercept": 1 } });

    expect(answer(unit, "set_par_slope,1.250000\n")).toBe("PAR slope saved and verified\n");
    expect(answer(unit, "set_par_icept,7.500000\n")).toBe(
      "PAR intercept save failed: ESP_ERR_NVS_NOT_ENOUGH_SPACE\n",
    );
    expect(answer(unit, "get_spec_cal\n")).toMatch(/\npar_slope:1\.25\npar_intercept:0\n$/);

    expect(answer(unit, "set_par_icept,7.500000\n")).toBe("PAR intercept saved and verified\n");
    expect(answer(unit, "get_spec_cal\n")).toMatch(/\npar_slope:1\.25\npar_intercept:7\.5\n$/);
  });

  it("keeps a written slope and intercept across a reboot, still marked as swept", () => {
    const { unit } = unitOnBench();
    answer(unit, "set_par_slope,1.250000\n");
    answer(unit, "set_par_icept,7.500000\n");

    answer(unit, "reboot\n");

    expect(answer(unit, "get_spec_cal\n")).toMatch(/\npar_slope:1\.25\npar_intercept:7\.5\n$/);
    expect(decodeSpecRaw(answer(unit, GET_SPEC_RAW)).flags & TIER_THREE_STORED).toBe(
      TIER_THREE_STORED,
    );
  });

  it("answers cmd 35 after its two exposures with the frame and settings run_esp.cpp writes", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(800);

    const reply = unit.receive(GET_SPEC_RAW);
    const reading = decodeSpecRaw(reply.map(({ text }) => text).join(""));

    expect(reply).toHaveLength(1);
    expect(reply[0]?.afterMs).toBeGreaterThanOrEqual(278);
    expect(reading).toMatchObject({
      format: 1,
      atime: 99,
      astep: 499,
      gainLow: 2,
      gainHigh: 2,
      flags: 0,
      satMask: 0,
      clipMask: 0,
    });
    expect(reading.raw.every((count) => count > 0 && count < 50_000)).toBe(true);
  });

  it("computes par_tier2, par and chan from the raw counts and the vectors get_spec_cal prints", () => {
    const { bench, unit } = unitOnBench();
    answer(unit, "set_par_slope,1.418000\n");
    answer(unit, "set_par_icept,1.540000\n");
    const calibration = specCalValues(answer(unit, "get_spec_cal\n"));
    bench.setLight(1200);

    const reading = decodeSpecRaw(answer(unit, GET_SPEC_RAW));
    const f32 = Math.fround;
    const slope = calibration.get("par_slope")?.[0] ?? Number.NaN;
    const intercept = calibration.get("par_intercept")?.[0] ?? Number.NaN;

    expect(reading.parTier2).toBe(firmwareParTier2(reading.raw, calibration));
    expect(reading.par).toBe(f32(f32(slope * reading.parTier2) + intercept));
    expect(reading.chan[1]).toBeCloseTo((reading.raw[1] / (2 * 139) - 0.00724927) * 65.289484, 2);
  });

  it("gives tier-2 PAR a line fits over a sweep of lamp settings, and par follows a written fit", () => {
    const { bench, unit } = unitOnBench();
    const sweep = [200, 500, 900, 1400, 2000].map((reference) => {
      bench.setLight(reference);
      return { reference, tier2: decodeSpecRaw(answer(unit, GET_SPEC_RAW)).parTier2 };
    });

    const n = sweep.length;
    const meanX = sweep.reduce((sum, { tier2 }) => sum + tier2, 0) / n;
    const meanY = sweep.reduce((sum, { reference }) => sum + reference, 0) / n;
    const sxy = sweep.reduce((sum, p) => sum + (p.tier2 - meanX) * (p.reference - meanY), 0);
    const sxx = sweep.reduce((sum, p) => sum + (p.tier2 - meanX) ** 2, 0);
    const slope = sxy / sxx;
    const intercept = meanY - slope * meanX;
    const residual = sweep.reduce(
      (sum, p) => sum + (p.reference - (slope * p.tier2 + intercept)) ** 2,
      0,
    );
    const total = sweep.reduce((sum, p) => sum + (p.reference - meanY) ** 2, 0);

    expect(1 - residual / total).toBeGreaterThan(0.9999);

    answer(unit, `set_par_slope,${slope.toFixed(6)}\n`);
    answer(unit, `set_par_icept,${intercept.toFixed(6)}\n`);
    bench.setLight(1100);
    const reading = decodeSpecRaw(answer(unit, GET_SPEC_RAW));

    expect(Math.abs(reading.par / 1100 - 1)).toBeLessThan(0.01);
    expect(reading.flags & TIER_THREE_STORED).toBe(TIER_THREE_STORED);
  });

  it("flags every channel clipped at its dark offset in the dark, and par falls to the intercept", () => {
    const { bench, unit } = unitOnBench();
    answer(unit, "set_par_icept,2.500000\n");
    bench.setLight(0);

    const reading = decodeSpecRaw(answer(unit, GET_SPEC_RAW));

    expect(reading.raw).toEqual(Array.from({ length: 10 }, () => 0));
    expect(reading.clipMask).toBe(0x3ff);
    expect(reading.flags & 0xff).toBe(0b10);
    expect(reading.parTier2).toBe(0);
    expect(reading.par).toBe(2.5);
  });

  it("flags every channel at digital full scale under a light past the chip's range", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(150_000);

    const reading = decodeSpecRaw(answer(unit, GET_SPEC_RAW));

    expect(reading.raw).toEqual(Array.from({ length: 10 }, () => 50_000));
    expect(reading.satMask).toBe(0x3ff);
    expect(reading.flags & 0xff).toBe(0b01);
  });

  it("waits for all eight command bytes before it reads", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(800);

    expect(unit.receive(GET_SPEC_RAW.slice(0, 4))).toEqual([]);
    expect(decodeSpecRaw(answer(unit, GET_SPEC_RAW.slice(4))).format).toBe(1);
  });

  it("fails loudly on a binary command it does not simulate", () => {
    const { unit } = unitOnBench();

    expect(() => answer(unit, "\xa0\x1f\0\0\0\0\0\0\0")).toThrow(
      /does not answer binary command 31/,
    );
  });

  it("answers set_currents with the three bytes it now holds, a line feed after them", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, PULSE_LEDS_OFF)).toBe("Currents set to 0, 0, 0\n");
  });

  it("takes any set_currents value as the byte a uint8_t cast leaves, refusing none", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_currents,300,-1,abc\n")).toBe("Currents set to 44, 255, 0\n");
  });

  it("forgets set_currents at a reboot and pulses its LEDs at the defaults again", () => {
    const { unit } = unitOnBench();
    answer(unit, PULSE_LEDS_OFF);

    answer(unit, "reboot\n");

    expect(() => answer(unit, SWEEP_TRACE)).toThrow(/at pulse currents 110,40,20/);
  });

  it("dumps the sweep's arrun2 trace in the COMPUTER sink after the run, then Data sent", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(1000);
    answer(unit, ledSetting(90));
    answer(unit, PULSE_LEDS_OFF);

    const reply = unit.receive(SWEEP_TRACE);
    const text = reply.map((segment) => segment.text).join("");

    expect(reply).toHaveLength(1);
    expect(reply[0]?.afterMs).toBeCloseTo(15 + 3 * 0.41 + 4 * 100, 6);
    expect(text).toMatch(
      /^Data:env,Length:1\t2500,\nData:s_630,Length:5\t(120,){5}\nData:r_630,Length:5\t(80,){5}\nData:sun,Length:5\t(0,){5}\nData:leaf,Length:5\t(0,){5}\nData:timing,Length:2\t\d+,\d+,\nData sent\r\n$/,
    );
    const [start, end] = traceBuffers(text).get("timing") ?? [];
    expect(end - start).toBe(Math.round((15 + 3 * 0.41 + 4 * 100) * 1000));
    expect(unit.stored.ledLevel).toBe(0);
  });

  it("reads sun-vis from the light cmd 35 reads at the same point, once a baseline is stored", () => {
    const { bench, unit } = unitOnBench();
    answer(unit, "set_baseline,120,80,15,22,9,4\n");
    answer(unit, PULSE_LEDS_OFF);

    for (const reference of [500, 1000, 2000]) {
      bench.setLight(reference);
      const clear = decodeSpecRaw(answer(unit, GET_SPEC_RAW)).raw[9];
      const trace = traceBuffers(answer(unit, SWEEP_TRACE));

      expect(Math.abs(mean(trace.get("sun")) / (100 * clear) - 1)).toBeLessThan(0.005);
      expect(trace.get("s_630")).toEqual([0, 0, 0, 0, 0]);
      expect(trace.get("leaf")).toEqual([0, 0, 0, 0, 0]);
    }
  });

  it("averages sun and leaf over each eight pulses, and stores none for fewer", () => {
    const { unit } = unitOnBench();
    answer(unit, PULSE_LEDS_OFF);
    answer(unit, "set_baseline,0,0,0,0,0,0\n");

    const sixteen = traceBuffers(answer(unit, "arrun2,1,0,2,0,0,16,0,100,0,2,\n"));
    const five = traceBuffers(answer(unit, "arrun2,1,0,2,0,0,5,0,100,0,2,\n"));

    expect(sixteen.get("s_630")).toHaveLength(16);
    expect(sixteen.get("leaf")).toEqual([22, 22]);
    expect(five.has("sun")).toBe(false);
    expect(five.has("leaf")).toBe(false);
  });

  it("adds the 730 channels for a line of type 1", () => {
    const { unit } = unitOnBench();
    answer(unit, PULSE_LEDS_OFF);

    const trace = traceBuffers(answer(unit, "arrun2,1,0,1,0,0,3,0,10,0,1,\n"));

    expect([...trace.keys()]).toEqual([
      "env",
      "s_630",
      "r_630",
      "sun",
      "leaf",
      "s_730",
      "r_730",
      "timing",
    ]);
    expect(trace.get("s_730")).toEqual([9, 9, 9]);
  });

  it.each([
    ["no lines", "arrun2,0,0\n", -2],
    ["seventeen lines", "arrun2,17,0\n", -2],
    ["no pulses", "arrun2,1,0,2,0,0,0,0,10,0,1,\n", -2],
    ["a rate of zero", "arrun2,1,0,2,0,0,5,0,0,0,1,\n", -2],
    ["an unknown subsampling", "arrun2,1,0,2,0,0,5,0,10,0,3,\n", -2],
    ["an unknown line type", "arrun2,1,0,3,0,0,5,0,10,0,1,\n", -2],
    ["2000 points, past the buffers", "arrun2,1,0,2,0,7,208,0,10,0,1,\n", -2],
    ["a rate above 2 kHz", "arrun2,1,0,2,0,0,5,7,209,0,1,\n", -8],
  ])("refuses an arrun2 with %s as run_arr_trigger() does", (_case, write, code) => {
    const { unit } = unitOnBench();
    answer(unit, PULSE_LEDS_OFF);

    expect(answer(unit, write)).toBe(`ERROR arrun2 ${String(code)}\n`);
  });

  it("fails loudly on an arrun2 it does not simulate: pulse LEDs on, or far-red", () => {
    const { unit } = unitOnBench();

    expect(() => answer(unit, SWEEP_TRACE)).toThrow(/does not run the array/);
    answer(unit, PULSE_LEDS_OFF);
    expect(() => answer(unit, "arrun2,1,0,2,1,0,5,0,10,0,1,\n")).toThrow(/does not run the array/);
  });

  it.each([
    ["40 pulses at 10 Hz", "arrun2,1,0,2,0,0,40,0,10,0,1,\n"],
    ["32 pulses at 10 Hz", "arrun2,1,0,2,0,0,32,0,10,0,1,\n"],
    ["200 pulses at 47 Hz", "arrun2,1,0,2,0,0,200,0,47,0,1,\n"],
  ])(
    "fails loudly on %s, a line that reads env again past 2 s with ten pulses left",
    (_case, write) => {
      const { unit } = unitOnBench();
      answer(unit, PULSE_LEDS_OFF);

      expect(() => answer(unit, write)).toThrow(/does not run the array/);
    },
  );

  it.each([
    ["31 pulses at 10 Hz, whose last pulse with ten left lands before 2 s", "0,0,31,0,10,0"],
    ["200 pulses at 48 Hz, a period of 20 ms", "0,0,200,0,48,0"],
    ["40 pulses at 10 Hz under actinic 50", "0,0,40,0,10,50"],
  ])("answers %s with the run's one env point", (_case, line) => {
    const { unit } = unitOnBench();
    answer(unit, PULSE_LEDS_OFF);

    const trace = traceBuffers(answer(unit, `arrun2,1,0,2,${line},1,\n`));

    expect(trace.get("env")).toEqual([2500]);
  });

  describe("on a serial bench", () => {
    it("prints get_par only after its two exposures", async () => {
      vi.useFakeTimers();
      const { bench, unit } = unitOnBench();
      bench.setLight(400);
      const arrivals: { at: number; chunk: string }[] = [];
      const serial = new SerialBench({
        deliver: (_portId, chunk) => {
          arrivals.push({ at: Date.now() - start, chunk });
          return Promise.resolve();
        },
        unplug: () => Promise.resolve(),
      });
      serial.plug(unit);
      const start = Date.now();

      serial.write("ambit", "get_par\n");
      await vi.advanceTimersByTimeAsync(10_000);

      expect(arrivals[0]?.at).toBeGreaterThanOrEqual(278);
      expect(arrivals.map(({ chunk }) => chunk).join("")).toMatch(/^\d+\.\d{2}\r\n(\d+,){9}\d+\n$/);
    });

    it("delivers cmd 35's frame byte for byte, in chunks, after its two exposures", async () => {
      vi.useFakeTimers();
      const { bench, unit } = unitOnBench();
      bench.setLight(800);
      const arrivals: { at: number; chunk: string }[] = [];
      const serial = new SerialBench({
        deliver: (_portId, chunk) => {
          arrivals.push({ at: Date.now() - start, chunk });
          return Promise.resolve();
        },
        unplug: () => Promise.resolve(),
      });
      serial.plug(unit);
      const start = Date.now();

      serial.write("ambit", GET_SPEC_RAW);
      await vi.advanceTimersByTimeAsync(10_000);
      const reading = decodeSpecRaw(arrivals.map(({ chunk }) => chunk).join(""));

      expect(arrivals.length).toBeGreaterThan(1);
      expect(arrivals[0]?.at).toBeGreaterThanOrEqual(278);
      expect(reading).toMatchObject({ format: 1, atime: 99, astep: 499 });
      expect(serial.written("ambit")).toBe(GET_SPEC_RAW);
    });
  });
});
