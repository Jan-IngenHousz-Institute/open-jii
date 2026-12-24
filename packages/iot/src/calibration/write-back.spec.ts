import { beforeEach, describe, expect, it, vi } from "vitest";

import { AmbitDriver } from "../driver/ambit/driver.ts";
import { MiniParDriver } from "../driver/minipar/driver.ts";
import { MultispeqDriver } from "../driver/multispeq/driver.ts";
import type { MockTransport } from "../driver/testing/mock-transport.ts";
import { createMockTransport } from "../driver/testing/mock-transport.ts";
import {
  canWriteCalibration,
  formatCoefficient,
  isWorthWritingAgain,
  mayHoldPartOfWrite,
  standingWrites,
  writableCalibrationBlocks,
  writeCalibrationBlocks,
  writeReach,
} from "./write-back.ts";
import type { CoefficientWriteResult } from "./write-back.ts";

interface ConsoleState {
  slope: number;
  intercept: number;
  channels: number[];
}

/**
 * A MiniPAR console as the firmware behaves: writers echo what they stored, the
 * spectral writer answers in JSON with six decimals, and both readbacks report the
 * stored values with six decimals.
 */
function miniparConsole(
  overrides: Partial<Record<string, string | ((previousSends: number) => string)>> = {},
): MockTransport & {
  sent: string[];
  state: ConsoleState;
} {
  const transport = createMockTransport();
  const sent: string[] = [];
  const state: ConsoleState = { slope: 1, intercept: 0, channels: new Array<number>(18).fill(0) };
  const six = (value: number) => value.toFixed(6);
  // The console stores the float it parsed and prints it back at two decimals.
  const printed = (value: number) => value.toFixed(2);

  function reply(line: string): string {
    const [name, first, second] = line.split(",");
    switch (name) {
      case "cal_par_slope":
        state.slope = Number(first);
        return `\n${printed(Number(first))}\n`;
      case "cal_par_intercept":
        state.intercept = Number(first);
        return `\n${printed(Number(first))}\n`;
      case "get_cal_par":
        return `\nslope=${six(state.slope)},intercept=${six(state.intercept)}\n`;
      case "set_spec_coeff":
        state.channels[Number(first)] = Number(second);
        return `{"spectrometer_coeff":{"channel":${first},"value":${six(Number(second))}}}\n`;
      case "get_spec_coeff":
        return `\n${state.channels.map(six).join(",")}\n`;
      default:
        return "error:unknown_command\n";
    }
  }

  vi.mocked(transport.send).mockImplementation((payload: string) => {
    const line = payload.trim();
    const [name = ""] = line.split(",");
    const previousSends = sent.filter((earlier) => earlier.split(",")[0] === name).length;
    sent.push(line);
    const override = overrides[name];
    const answer =
      typeof override === "function" ? override(previousSends) : (override ?? reply(line));
    setTimeout(() => transport.simulateData(answer), 0);
    return Promise.resolve();
  });
  return Object.assign(transport, { sent, state });
}

interface AmbitState {
  spec: number;
  act: number;
  adpd: number[];
  parSlope: number;
  parIntercept: number;
}

/** `get_cal_par` on a unit nobody calibrated. */
const HELD_PAIR = "\nslope=1.000000,intercept=0.000000\n";

/** The dump `reboot` prints, carrying the coefficients the device holds by then. */
function ambitBootDump(state: Pick<AmbitState, "spec" | "act" | "adpd">): string {
  return [
    "rst:0x1 boot:0x13",
    `Calibration: ADPD: ${state.adpd.join("\t")}`,
    `Calibration: Name:AmbitV004 Actinic:${state.act.toFixed(4)} Spec:${state.spec.toFixed(4)} Emit:0.9910`,
    "FW: MAC:A0:B1:C2:D3:E4:F5\tSize:1245184\tDate:Mar  5 2026",
    "FW: 1.1.3",
    "",
  ].join("\n");
}

/** `get_spec_cal` as the firmware prints it, `%.9g` throughout. */
function ambitSpecCal(state: AmbitState): string {
  const vector = (value: number) => new Array<number>(10).fill(value).join(",");
  return [
    `spec_offset:${vector(0.002)}`,
    `spec_sens:${vector(35)}`,
    `par_weight:${vector(40)}`,
    `par_slope:${String(Number(state.parSlope.toPrecision(9)))}`,
    `par_intercept:${String(Number(state.parIntercept.toPrecision(9)))}`,
    "",
  ].join("\n");
}

/**
 * An Ambit console as the firmware behaves: the gain writers answer nothing at all,
 * the baseline and tier-3 writers answer their one line, `reboot` prints what the device
 * now holds and `get_spec_cal` the tier-3 pair. The wake handshake belongs to the driver,
 * so only the write-back's own lines are recorded. An override is a fixed reply, or one
 * worked out from the line and how many times the command was sent before.
 */
function ambitConsole(
  overrides: Partial<
    Record<string, string | ((line: string, previousSends: number) => string)>
  > = {},
): MockTransport & {
  sent: string[];
  state: AmbitState;
} {
  const transport = createMockTransport();
  const sent: string[] = [];
  const state: AmbitState = {
    spec: 1,
    act: 1,
    adpd: [0, 0, 0, 0, 0, 0],
    parSlope: 1,
    parIntercept: 0,
  };

  function reply(line: string): string {
    const [name, ...args] = line.split(",");
    switch (name) {
      case "hello":
        return "NEW Bench Ready\n";
      case "set_spec":
        state.spec = Number(args[0]);
        return "";
      case "set_act":
        state.act = Number(args[0]);
        return "";
      case "set_baseline":
        state.adpd = args.map(Number);
        return "Baseline saved and verified\n";
      case "set_par_slope":
        state.parSlope = Number(args[0]);
        return "PAR slope saved and verified\n";
      case "set_par_icept":
        state.parIntercept = Number(args[0]);
        return "PAR intercept saved and verified\n";
      case "get_spec_cal":
        return ambitSpecCal(state);
      case "reboot":
        return ambitBootDump(state);
      default:
        return "BAD COMMAND\n";
    }
  }

  vi.mocked(transport.send).mockImplementation((payload: string) => {
    const line = payload.trim();
    const [name = ""] = line.split(",");
    const previousSends = sent.filter((earlier) => earlier.split(",")[0] === name).length;
    if (name !== "hello") {
      sent.push(line);
    }
    const override = overrides[name];
    const answer =
      typeof override === "function" ? override(line, previousSends) : (override ?? reply(line));
    setTimeout(() => transport.simulateData(answer), 0);
    return Promise.resolve();
  });
  return Object.assign(transport, { sent, state });
}

const noSleep = { sleep: () => Promise.resolve() };
const MINIPAR_BLOCKS = { par: { coefficients: { slope: 0.96, intercept: -1.08 } } };
const AMBIT_BASELINE = [1021, 987, 1103, 954, 1200, 1015];
const AMBIT_BLOCKS = {
  par: { coefficients: { spec: 1.1893 } },
  led: { coefficients: { act: 0.2412 } },
  baseline: { coefficients: { channels: AMBIT_BASELINE } },
};
const AMBIT_TIER3_BLOCKS = { par: { coefficients: { slope: 1.0523, intercept: -0.48 } } };
const SPECTRAL = [
  0.00785574, 0.00343847, 0.00284895, 0.00289513, 0.00246484, 0.00230161, 0.0025635, 0.000852164,
  -0.000739113, 0,
];
const SPECTRAL_BLOCKS = { spec: { coefficients: { channel_coefficients: SPECTRAL } } };
const MULTISPEQ_SPAD_BLOCKS = {
  spad: { coefficients: { offset: -40, scale: 85.1235, yint: -1.0729 } },
};

interface MultispeqMemory {
  spad_scale: number;
  spad_offset: number;
  spad_yint: number;
  calTimes: number[];
}

/**
 * A MultispeQ console as firmware ea1f8c5 behaves: the SPAD setters and setCalTime store in
 * silence, and print_memory prints the stored floats with three decimals and ends on its
 * brace with no line ending. Nothing it does not know is answered.
 */
function multispeqConsole(overrides: Partial<Record<string, string>> = {}): MockTransport & {
  sent: string[];
  memory: MultispeqMemory;
} {
  const transport = createMockTransport();
  const sent: string[] = [];
  const memory: MultispeqMemory = {
    spad_scale: 70,
    spad_offset: 0,
    spad_yint: 0,
    calTimes: [0, 0, 0, 0, 0, 0, 0],
  };
  const stored = (text: string) => Math.fround(Number(text));
  const three = (value: number) => value.toFixed(3);

  function reply(line: string): string {
    const [name, argument = ""] = line.split("+");
    switch (name) {
      case "set_spad_scale":
        memory.spad_scale = stored(argument);
        return "";
      case "set_spad_offset":
        memory.spad_offset = stored(argument);
        return "";
      case "set_spad_yint":
        memory.spad_yint = stored(argument);
        return "";
      case "setCalTime":
        memory.calTimes[Number(argument)] = 1766314800;
        return "";
      case "print_memory":
        return (
          `{"device_name":"MultispeQ","device_version":"2","device_id":"0a:1b:2c:3d","firmware":3.211,` +
          `"calTimes":[${memory.calTimes.join(",")},0],"spad_scale":${three(memory.spad_scale)},` +
          `"spad_offset":${three(memory.spad_offset)},"spad_yint":${three(memory.spad_yint)},"par_tweak":1.000}`
        );
      default:
        return `bad command:${name}\n`;
    }
  }

  vi.mocked(transport.send).mockImplementation((payload: string) => {
    const line = payload.trim();
    sent.push(line);
    const [name = ""] = line.split("+");
    const answer = overrides[name] ?? reply(line);
    if (answer !== "") {
      setTimeout(() => transport.simulateData(answer), 0);
    }
    return Promise.resolve();
  });
  return Object.assign(transport, { sent, memory });
}

/** The 18-channel readback line for the written coefficients, with one channel replaced. */
function spectralReadback(replaceIndex: number, replacement: number): string {
  const held = [...SPECTRAL, ...new Array<number>(8).fill(0)];
  held[replaceIndex] = replacement;
  return `\n${held.map((value) => value.toFixed(6)).join(",")}\n`;
}

/** The write's own commands are what these check; what follows them has its own tests. */
const NO_STATE = new Error("The unit is not asked for its state here");

describe("formatCoefficient", () => {
  it("keeps six significant digits and drops trailing zeros", () => {
    expect(formatCoefficient(0.96)).toBe("0.96");
    expect(formatCoefficient(1.189347)).toBe("1.18935");
    expect(formatCoefficient(-1.08)).toBe("-1.08");
    expect(formatCoefficient(100)).toBe("100");
  });
});

describe("canWriteCalibration", () => {
  it("accepts MiniPAR PAR blocks", () => {
    expect(canWriteCalibration("minipar", MINIPAR_BLOCKS)).toBe(true);
  });

  it("accepts the MiniPAR spectral block", () => {
    expect(canWriteCalibration("minipar", SPECTRAL_BLOCKS)).toBe(true);
  });

  it("accepts the Ambit gain and baseline blocks", () => {
    expect(canWriteCalibration("ambit", AMBIT_BLOCKS)).toBe(true);
  });

  it("accepts the MultispeQ SPAD block", () => {
    expect(canWriteCalibration("multispeq", MULTISPEQ_SPAD_BLOCKS)).toBe(true);
  });

  // The tool-board LED calibration stays on record: only SPAD reaches a MultispeQ.
  it("keeps a MultispeQ's other calibrations on record only", () => {
    const led = { led1: { coefficients: { slope: 0.12, intercept: -6 } } };

    expect(canWriteCalibration("multispeq", led)).toBe(false);
  });

  it("accepts an Ambit PAR block of slope and intercept", () => {
    expect(writableCalibrationBlocks("ambit", AMBIT_TIER3_BLOCKS)).toEqual(["par"]);
  });

  it("refuses a family with no writers", () => {
    expect(canWriteCalibration("generic", MINIPAR_BLOCKS)).toBe(false);
  });

  it("refuses a coefficient the family has no command for", () => {
    expect(canWriteCalibration("minipar", { par: { coefficients: { gain: 2 } } })).toBe(false);
  });

  // A device whose vendor tool owns one coefficient would otherwise have its entire
  // calibration recorded and never written, under a message blaming the family.
  it("offers the write when only some blocks can be written", () => {
    const mixed = { ...MINIPAR_BLOCKS, telemetry: { coefficients: { gain: 2 } } };

    expect(writableCalibrationBlocks("minipar", mixed)).toEqual(["par"]);
    expect(canWriteCalibration("minipar", mixed)).toBe(true);
  });

  it("names nothing writable for a family with no writers at all", () => {
    expect(writableCalibrationBlocks("generic", MINIPAR_BLOCKS)).toEqual([]);
  });
});

describe("writeCalibrationBlocks", () => {
  let driver: MiniParDriver;

  beforeEach(() => {
    vi.useRealTimers();
    driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    vi.spyOn(driver, "getDeviceIdentity").mockRejectedValue(NO_STATE);
  });

  it("writes each coefficient as its console command, verifies the echo, then reads the block back", async () => {
    const transport = miniparConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results).toEqual({
      par: {
        verified: true,
        exchanges: [
          { command: "get_cal_par", reply: "slope=1.000000,intercept=0.000000" },
          { command: "cal_par_slope,0.96", reply: "0.96" },
          { command: "cal_par_intercept,-1.08", reply: "-1.08" },
          { command: "get_cal_par", reply: "slope=0.960000,intercept=-1.080000" },
        ],
      },
    });
    expect(transport.sent).toEqual([
      "get_cal_par",
      "cal_par_slope,0.96",
      "cal_par_intercept,-1.08",
      "get_cal_par",
    ]);
  });

  // A real fit is not two-decimal exact, and the console prints its echo at two decimals
  // while storing the whole float. Comparing the echo at full precision would fail every
  // such write, stop the block before its second coefficient, and leave the sensor with a
  // new slope against its old offset.
  it("writes a fit the console can only echo to two decimals, and confirms it from the readback", async () => {
    const transport = miniparConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "minipar",
      { par: { coefficients: { slope: 0.963412, intercept: -1.0826 } } },
      noSleep,
    );

    expect(results).toMatchObject({ par: { verified: true } });
    expect(results.par.error).toBeUndefined();
    expect(transport.sent).toEqual([
      "get_cal_par",
      "cal_par_slope,0.963412",
      "cal_par_intercept,-1.0826",
      "get_cal_par",
    ]);
    expect(transport.state).toMatchObject({ slope: 0.963412, intercept: -1.0826 });
  });

  // The echo still has to be the number that was sent, at the precision it is printed with.
  it("reports a coefficient the console echoed as a different number", async () => {
    const transport = miniparConsole({ cal_par_slope: "\n0.42\n" });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "minipar",
      { par: { coefficients: { slope: 0.963412 } } },
      noSleep,
    );

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/did not confirm "par.slope"/);
  });

  // The bench procedure sleeps 300 ms between the two writes so the console keeps up.
  it("pauses between consecutive console writes by the family's gap", async () => {
    const transport = miniparConsole();
    driver.initialize(transport);
    const sleep = vi.fn(() => Promise.resolve());

    await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, { sleep });

    expect(sleep.mock.calls).toEqual([[300], [300], [300]]);
  });

  // A wrong echo is the first signal that a write did not take.
  it("reports a block unverified when the echo disagrees", async () => {
    const transport = miniparConsole({ cal_par_intercept: "\n0.00\n" });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/did not confirm "par.intercept"/);
  });

  it("says nothing of earlier values on a block whose writes all took", async () => {
    driver.initialize(miniparConsole());

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par).toMatchObject({ verified: true });
    expect(results.par.earlierValues).toBeUndefined();
  });

  // A new slope against the old offset is a calibration nobody made.
  it("writes the previous pair back when the second command fails, and keeps every exchange", async () => {
    const transport = miniparConsole({
      cal_par_intercept: (previousSends) =>
        previousSends === 0 ? "error:out_of_range\n" : "\n0.00\n",
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toBe(
      'MiniPAR replied error:out_of_range; what the device held before ("par.slope" 1, "par.intercept" 0) was written back and read back',
    );
    expect(results.par.earlierValues).toBe("putBack");
    expect(results.par.exchanges).toEqual([
      { command: "get_cal_par", reply: "slope=1.000000,intercept=0.000000" },
      { command: "cal_par_slope,0.96", reply: "0.96" },
      {
        command: "cal_par_intercept,-1.08",
        reply: null,
        error: "MiniPAR replied error:out_of_range",
      },
      { command: "cal_par_slope,1", reply: "1.00" },
      { command: "cal_par_intercept,0", reply: "0.00" },
      { command: "get_cal_par", reply: "slope=1.000000,intercept=0.000000" },
    ]);
    expect(transport.state).toMatchObject({ slope: 1, intercept: 0 });
    expect(writeReach(results)).toBe("notWritten");
  });

  it("writes nothing when the pair the device holds cannot be read", async () => {
    const transport = miniparConsole({ get_cal_par: "\n???\n" });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/so nothing was written: "\?\?\?"/);
    expect(transport.sent).toEqual(["get_cal_par"]);
    expect(writeReach(results)).toBe("notWritten");
  });

  // The echo can agree while the stored value does not; the readback is the last word.
  it("reports a block unverified when the readback disagrees with what was written", async () => {
    const transport = miniparConsole({
      get_cal_par: (previousSends) =>
        previousSends === 0 ? HELD_PAIR : "\nslope=0.950000,intercept=-1.080000\n",
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/holds 0.95 for "par.slope" after writing 0.96/);
  });

  it("reports a block unverified when the readback leaves out a written coefficient", async () => {
    const transport = miniparConsole({
      get_cal_par: (previousSends) => (previousSends === 0 ? HELD_PAIR : "\nslope=0.960000\n"),
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/does not report "intercept"/);
  });

  it("reports a block unverified when the readback cannot be read", async () => {
    const transport = miniparConsole({
      get_cal_par: (previousSends) => (previousSends === 0 ? HELD_PAIR : "\n???\n"),
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/^Device readback for "par" could not be read; /);
    expect(results.par.exchanges).toContainEqual({ command: "get_cal_par", reply: "???" });
  });

  // Older firmware has no readback command; the echoes then stand on their own.
  it("lets the echoes stand when the firmware has no readback command", async () => {
    const transport = miniparConsole({ get_cal_par: "error:unknown_command\n" });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results).toMatchObject({ par: { verified: true } });
    expect(results.par.error).toBeUndefined();
    // The verdict rests on the echoes, and the record still shows the unit refused the read-back.
    expect(results.par.exchanges).toContainEqual({
      command: "get_cal_par",
      reply: null,
      error: "MiniPAR replied error:unknown_command",
    });
  });

  // The unit answered the same command before the writes, so its firmware has it.
  it("reports a block unverified when the unit calls a readback it answered before unknown", async () => {
    const transport = miniparConsole({
      get_cal_par: (previousSends) => (previousSends === 1 ? "error:unknown_command\n" : HELD_PAIR),
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toBe(
      'MiniPAR replied error:unknown_command; what the device held before ("par.slope" 1, "par.intercept" 0) was written back and read back',
    );
    expect(writeReach(results)).toBe("notWritten");
  });

  it("does not count a pair as given back when the unit calls its readback unknown", async () => {
    const transport = miniparConsole({
      cal_par_intercept: (previousSends) =>
        previousSends === 0 ? "error:out_of_range\n" : "\n0.00\n",
      get_cal_par: (previousSends) => (previousSends === 0 ? HELD_PAIR : "error:unknown_command\n"),
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.error).toBe(
      "MiniPAR replied error:out_of_range; writing back what the device held before failed: MiniPAR replied error:unknown_command",
    );
    expect(results.par.earlierValues).toBe("notPutBack");
    expect(writeReach(results)).toBe("unverified");
  });

  it("reports a block unverified when the device stops answering at the readback", async () => {
    const transport = miniparConsole({
      get_cal_par: (previousSends) => (previousSends === 0 ? HELD_PAIR : ""),
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/timeout/i);
    const readbacks = results.par.exchanges.filter(({ command }) => command === "get_cal_par");
    expect(readbacks[1]?.reply).toBeNull();
    expect(readbacks[1]?.error).toMatch(/timeout/i);
  });

  it("keeps a NUL in a refused write's device line as a replacement character in the block's error", async () => {
    const transport = miniparConsole({ cal_par_slope: "error:out_of\u0000range\n" });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toContain("MiniPAR replied error:out_of\uFFFDrange");
    expect(results.par.exchanges).toContainEqual({
      command: "cal_par_slope,0.96",
      reply: null,
      error: "MiniPAR replied error:out_of\uFFFDrange",
    });
  });

  it("keeps a reply's stray NUL as a replacement character, so the record can hold it", async () => {
    const transport = miniparConsole({ cal_par_slope: "\n0.96\u0000\n" });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.exchanges).toContainEqual({
      command: "cal_par_slope,0.96",
      reply: "0.96\uFFFD",
    });
  });

  it("stops a block at its first failure so a half-written block is never good", async () => {
    const transport = miniparConsole({ cal_par_slope: "\nERR\n" });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(transport.sent).not.toContain("cal_par_intercept,-1.08");
  });

  it("surfaces a firmware error reply as the block's error", async () => {
    const transport = miniparConsole({ cal_par_slope: "error:out_of_range\n" });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/error:out_of_range/);
  });

  describe("array coefficients", () => {
    it("writes one entry per command, paced, verifies each JSON echo, and checks the readback prefix", async () => {
      const transport = miniparConsole();
      driver.initialize(transport);
      const sleep = vi.fn(() => Promise.resolve());

      const { results } = await writeCalibrationBlocks(driver, "minipar", SPECTRAL_BLOCKS, {
        sleep,
      });

      expect(results).toMatchObject({ spec: { verified: true } });
      expect(results.spec.error).toBeUndefined();
      expect(transport.sent.slice(0, 2)).toEqual([
        "set_spec_coeff,0,0.00785574",
        "set_spec_coeff,1,0.00343847",
      ]);
      expect(transport.sent).toHaveLength(SPECTRAL.length + 1);
      expect(transport.sent[SPECTRAL.length]).toBe("get_spec_coeff");
      // 100 ms between the ten entries, then the family gap before the readback.
      expect(sleep.mock.calls).toEqual([...Array<[number]>(9).fill([100]), [300]]);
    });

    // The device holds 18 channels and a definition may write fewer; the written prefix must match.
    it("reports an array unverified when a written channel reads back differently", async () => {
      const transport = miniparConsole({ get_spec_coeff: spectralReadback(2, 0.5) });
      driver.initialize(transport);

      const { results } = await writeCalibrationBlocks(driver, "minipar", SPECTRAL_BLOCKS, noSleep);

      expect(results.spec.verified).toBe(false);
      expect(results.spec.error).toMatch(/holds .* for "spec.channel_coefficients"/);
    });

    it("ignores channels the definition did not write", async () => {
      const transport = miniparConsole({ get_spec_coeff: spectralReadback(17, 0.5) });
      driver.initialize(transport);

      const { results } = await writeCalibrationBlocks(driver, "minipar", SPECTRAL_BLOCKS, noSleep);

      expect(results).toMatchObject({ spec: { verified: true } });
      expect(results.spec.error).toBeUndefined();
    });

    it("stops the array at the first entry the device does not confirm", async () => {
      const transport = miniparConsole({
        set_spec_coeff: '{"spectrometer_coeff":{"channel":0,"value":0.000000}}\n',
      });
      driver.initialize(transport);

      const { results } = await writeCalibrationBlocks(driver, "minipar", SPECTRAL_BLOCKS, noSleep);

      expect(results.spec.verified).toBe(false);
      expect(results.spec.error).toMatch(/did not confirm "spec.channel_coefficients\[0\]"/);
      expect(transport.sent).toEqual(["set_spec_coeff,0,0.00785574"]);
    });

    it("refuses an array coefficient on a scalar writer", async () => {
      const transport = miniparConsole();
      driver.initialize(transport);

      const { results } = await writeCalibrationBlocks(
        driver,
        "minipar",
        { par: { coefficients: { slope: [1, 2, 3] } } },
        noSleep,
      );

      expect(results.par.error).toMatch(/not a scalar/);
      expect(transport.sent).toEqual([]);
    });

    it("refuses a scalar on an array writer", async () => {
      const transport = miniparConsole();
      driver.initialize(transport);

      const { results } = await writeCalibrationBlocks(
        driver,
        "minipar",
        { spec: { coefficients: { channel_coefficients: 0.5 } } },
        noSleep,
      );

      expect(results.spec.error).toMatch(/not an array/);
      expect(transport.sent).toEqual([]);
    });
  });

  it("reports a block the family has no writers for without touching the device", async () => {
    const transport = miniparConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "minipar",
      { tph: { coefficients: { offset: 0.5 } } },
      noSleep,
    );

    expect(results.tph).toEqual({
      verified: false,
      error: 'No writers for block "tph"',
      isUnchanged: true,
      exchanges: [],
    });
    expect(transport.sent).toEqual([]);
  });

  it("reports a coefficient the family has no command for without touching the device", async () => {
    const transport = miniparConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "minipar",
      { par: { coefficients: { gain: 1.5 } } },
      noSleep,
    );

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/No writer for coefficient "par.gain"/);
    expect(transport.sent).toEqual([]);
  });

  // The writers used to be resolved as the block was sent, so a block with one uncovered
  // coefficient was already half on the device when the refusal came back.
  it("refuses a block with one uncovered coefficient before sending any of it", async () => {
    const transport = miniparConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "minipar",
      { par: { coefficients: { slope: 0.96, gain: 1.5 } } },
      noSleep,
    );

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/No writer for coefficient "par.gain"/);
    expect(transport.sent).toEqual([]);
  });

  it("reports every block of an unsupported family without touching the device", async () => {
    const transport = miniparConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "generic", MINIPAR_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/cannot write calibrations to a generic/);
    expect(transport.sent).toEqual([]);
  });
});

describe("writeCalibrationBlocks to an Ambit device", () => {
  let driver: AmbitDriver;

  beforeEach(() => {
    vi.useRealTimers();
    // A reboot dump ends on the console going quiet, and the firmware pauses mid-dump,
    // so each of these spends the command's real 1.5 s window. Given room rather than
    // left at the default, where a loaded machine turns the margin into a flake.
    vi.setConfig({ testTimeout: 20_000 });
    driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
    vi.spyOn(driver, "readDeviceState").mockRejectedValue(NO_STATE);
  });

  // The gains answer nothing and the boot dump is the only readback, so a session
  // that writes everything still reboots the device once.
  it("writes both gains and the baseline, then reads all three back from one reboot", async () => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "ambit", AMBIT_BLOCKS, noSleep);

    const dump = ambitBootDump({ spec: 1.1893, act: 0.2412, adpd: AMBIT_BASELINE }).trim();
    const reboot = { command: "reboot", reply: dump };
    expect(results).toEqual({
      par: { verified: true, exchanges: [{ command: "set_spec, 1.1893", reply: null }, reboot] },
      led: { verified: true, exchanges: [{ command: "set_act, 0.2412", reply: null }, reboot] },
      baseline: {
        verified: true,
        exchanges: [
          {
            command: "set_baseline,1021,987,1103,954,1200,1015",
            reply: "Baseline saved and verified",
          },
          reboot,
        ],
      },
    });
    expect(transport.sent).toEqual([
      "set_spec, 1.1893",
      "set_act, 0.2412",
      "set_baseline,1021,987,1103,954,1200,1015",
      "reboot",
    ]);
  });

  // The baseline is the one Ambit writer that answers, and only one line counts.
  it("reports the baseline unverified with what the device said instead", async () => {
    const transport = ambitConsole({ set_baseline: "Baseline mismatch: channel 3\n" });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { baseline: { coefficients: { channels: AMBIT_BASELINE } } },
      noSleep,
    );

    expect(results.baseline.verified).toBe(false);
    expect(results.baseline.error).toMatch(/Baseline mismatch: channel 3/);
    expect(results.baseline.exchanges).toEqual([
      {
        command: "set_baseline,1021,987,1103,954,1200,1015",
        reply: "Baseline mismatch: channel 3",
      },
    ]);
    expect(transport.sent).toEqual(["set_baseline,1021,987,1103,954,1200,1015"]);
  });

  it("keeps a command the console rejects with the driver's reason, not as silence", async () => {
    const transport = ambitConsole({ set_baseline: "BAD COMMAND\n" });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { baseline: { coefficients: { channels: AMBIT_BASELINE } } },
      noSleep,
    );

    expect(results.baseline.verified).toBe(false);
    expect(results.baseline.exchanges).toEqual([
      {
        command: "set_baseline,1021,987,1103,954,1200,1015",
        reply: null,
        error: "Ambit rejected the command: set_baseline",
      },
    ]);
  });

  // A gain the dump disagrees with leaves that block unverified and nothing else:
  // the operator re-runs the sweep, the platform does not roll the device back.
  it("reports the gain whose boot dump disagrees unverified, and leaves the device alone", async () => {
    const transport = ambitConsole({
      reboot: ambitBootDump({ spec: 1.18, act: 0.2412, adpd: AMBIT_BASELINE }),
    });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "ambit", AMBIT_BLOCKS, noSleep);

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/holds 1.18 for "par.spec" after writing 1.1893/);
    expect(results.led).toMatchObject({ verified: true });
    expect(results.baseline).toMatchObject({ verified: true });
    expect(results.par.exchanges.map(({ command }) => command)).toEqual([
      "set_spec, 1.1893",
      "reboot",
    ]);
    // Nothing follows the reboot: the device keeps what it was given.
    expect(transport.sent).toEqual([
      "set_spec, 1.1893",
      "set_act, 0.2412",
      "set_baseline,1021,987,1103,954,1200,1015",
      "reboot",
    ]);
  });

  it("reports a block unverified when the boot dump never reaches its calibration line", async () => {
    const transport = ambitConsole({ reboot: "rst:0x1 boot:0x13\n" });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients: { spec: 1.1893 } } },
      noSleep,
    );

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/could not be read/);
  });

  // A dump that reaches its version line but not its coefficients parses to zeros, and
  // "the device holds 0" is a different and much worse claim than "nobody could read it".
  // Every Ambit restarts, so a refused restart is never firmware without it.
  it("reports every block unverified when the restart they are read back from is refused as unknown", async () => {
    await driver.initialize(ambitConsole());
    const send = driver.execute.bind(driver);
    vi.spyOn(driver, "execute").mockImplementation((command, options) =>
      command === "reboot"
        ? Promise.resolve({ success: false, error: new Error("error:unknown_command") })
        : send(command, options),
    );

    const { results } = await writeCalibrationBlocks(driver, "ambit", AMBIT_BLOCKS, noSleep);

    expect(Object.values(results).map(({ verified }) => verified)).toEqual([false, false, false]);
  });

  it("does not read a dump that stops after the version line as a device holding zero", async () => {
    const transport = ambitConsole({ reboot: "rst:0x1 boot:0x13\nFW: 1.1.3\n" });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients: { spec: 1.1893 } } },
      noSleep,
    );

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/could not be read/);
    expect(results.par.error).not.toMatch(/holds 0/);
  });

  // The gain goes on the wire with four decimals, so the dump can only ever answer four.
  // Without a tolerance matched to that, every fit with more digits reads as a bad write.
  it("accepts a dump that holds the four decimals the gain was written with", async () => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients: { spec: 1.189347 } } },
      noSleep,
    );

    expect(results.par).toMatchObject({ verified: true });
    expect(transport.sent).toEqual(["set_spec, 1.1893", "reboot"]);
  });

  it("names the value the wire carried when a gain disagrees, not the one behind it", async () => {
    const transport = ambitConsole({
      reboot: ambitBootDump({ spec: 1.18, act: 1, adpd: [0, 0, 0, 0, 0, 0] }),
    });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients: { spec: 1.189347 } } },
      noSleep,
    );

    expect(results.par.error).toMatch(/after writing 1.1893$/);
  });

  // The gains print nothing, so the driver's own fire, settle and hello re-verify is the
  // only sign the console took the write at all.
  it("reports a gain the console never came back ready from", async () => {
    const transport = ambitConsole({ hello: "still busy\n" });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients: { spec: 1.1893 } } },
      noSleep,
    );

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(/set_spec/);
  });

  // One command carries all six channels, so a value the firmware cannot store must
  // never reach the wire: half a baseline is worse than none.
  it("refuses a baseline channel outside the device's range before writing anything", async () => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { baseline: { coefficients: { channels: [1021, 987, 1103, 954, 1200, 16_777_216] } } },
      noSleep,
    );

    expect(results.baseline.verified).toBe(false);
    expect(results.baseline.error).toMatch(/needs whole numbers in \[0, 16777215\]/);
    expect(transport.sent).toEqual([]);
  });

  it("refuses a scalar on the baseline writer", async () => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { baseline: { coefficients: { channels: 1021 } } },
      noSleep,
    );

    expect(results.baseline.error).toMatch(/not an array/);
    expect(transport.sent).toEqual([]);
  });

  it("refuses a baseline that is not six channels before writing anything", async () => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { baseline: { coefficients: { channels: [1021, 987, 1103] } } },
      noSleep,
    );

    expect(results.baseline.error).toMatch(/needs 6 values, not 3/);
    expect(transport.sent).toEqual([]);
  });
});

describe("writeCalibrationBlocks to a MultispeQ", () => {
  let driver: MultispeqDriver;

  beforeEach(() => {
    vi.useRealTimers();
    // The console default: a setter that waited for a reply would sit out a minute and cancel.
    driver = new MultispeqDriver(undefined, { timeout: 60_000 });
    vi.spyOn(driver, "getDeviceIdentity").mockRejectedValue(NO_STATE);
  });

  it("sends the three setters and the calibration time, then verifies them in the memory print", async () => {
    const transport = multispeqConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "multispeq",
      MULTISPEQ_SPAD_BLOCKS,
      noSleep,
    );

    expect(results.spad.verified).toBe(true);
    expect(results.spad.error).toBeUndefined();
    expect(transport.sent).toEqual([
      "set_spad_offset+-40+",
      "set_spad_scale+85.1235+",
      "set_spad_yint+-1.0729+",
      "setCalTime+5+",
      "print_memory",
    ]);
    expect(transport.memory.calTimes[5]).toBe(1766314800);
    expect(results.spad.exchanges.map((exchange) => exchange.command)).toEqual(transport.sent);
  });

  // The setters print nothing back, so a writer that waited would run to the deadline and
  // put the cancel switch on the wire behind a write that worked.
  it("waits for no setter's reply and sends no cancel", async () => {
    const transport = multispeqConsole();
    driver.initialize(transport);
    const execute = vi.spyOn(driver, "execute");

    const startedAt = Date.now();
    await writeCalibrationBlocks(driver, "multispeq", MULTISPEQ_SPAD_BLOCKS, noSleep);

    const silent = execute.mock.calls
      .filter(([, options]) => options?.expectReply === false)
      .map(([command]) => command);
    expect(silent).toEqual([
      "set_spad_offset+-40+",
      "set_spad_scale+85.1235+",
      "set_spad_yint+-1.0729+",
      "setCalTime+5+",
    ]);
    expect(transport.sent).not.toContain("-1+");
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });

  it("puts four decimals on the wire, as the bench script rounds them", async () => {
    const transport = multispeqConsole();
    driver.initialize(transport);

    await writeCalibrationBlocks(
      driver,
      "multispeq",
      { spad: { coefficients: { offset: -40, scale: 85.123456, yint: 2 } } },
      noSleep,
    );

    expect(transport.sent.slice(0, 3)).toEqual([
      "set_spad_offset+-40+",
      "set_spad_scale+85.1235+",
      "set_spad_yint+2+",
    ]);
  });

  // 1.23446 goes out as 1.2345 and prints back as 1.235: within the print's half digit of what
  // was sent, but not of the fit's own value.
  it("verifies a coefficient with more decimals than the wire carries against what was sent", async () => {
    const transport = multispeqConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "multispeq",
      { spad: { coefficients: { offset: -40, scale: 1.23446, yint: 2 } } },
      noSleep,
    );

    expect(transport.sent).toContain("set_spad_scale+1.2345+");
    expect(results.spad.error).toBeUndefined();
    expect(results.spad.verified).toBe(true);
  });

  // The driver hands the memory print back parsed; the write log keeps it as the unit's JSON.
  it("keeps the memory print among the block's exchanges", async () => {
    const transport = multispeqConsole();
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "multispeq",
      MULTISPEQ_SPAD_BLOCKS,
      noSleep,
    );

    const memoryPrint = results.spad.exchanges.find(({ command }) => command === "print_memory");
    expect(memoryPrint?.reply).toEqual(expect.any(String));
    expect(JSON.parse(memoryPrint?.reply ?? "")).toMatchObject({
      spad_scale: 85.123,
      spad_offset: -40,
      spad_yint: -1.073,
      calTimes: [0, 0, 0, 0, 0, 1766314800, 0, 0],
    });
  });

  it("reports the block unverified with what the memory print holds when it differs", async () => {
    const transport = multispeqConsole({
      print_memory:
        '{"device_name":"MultispeQ","spad_scale":70.000,"spad_offset":-40.000,"spad_yint":-1.073,"par_tweak":1.000}',
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "multispeq",
      MULTISPEQ_SPAD_BLOCKS,
      noSleep,
    );

    expect(results.spad.verified).toBe(false);
    expect(results.spad.error).toBe('Device holds 70 for "spad.scale" after writing 85.1235');
  });

  it("accepts a memory print one printed digit away from what was written", async () => {
    const transport = multispeqConsole({
      print_memory:
        '{"spad_scale":85.123,"spad_offset":-40.000,"spad_yint":-1.073,"par_tweak":1.000}',
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "multispeq",
      MULTISPEQ_SPAD_BLOCKS,
      noSleep,
    );

    expect(results.spad.verified).toBe(true);
  });

  it("reports the block unverified when the firmware's memory print carries no SPAD values", async () => {
    const transport = multispeqConsole({
      print_memory: '{"device_name":"MultispeQ","par_tweak":1.000}',
    });
    driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "multispeq",
      MULTISPEQ_SPAD_BLOCKS,
      noSleep,
    );

    expect(results.spad.verified).toBe(false);
    expect(results.spad.error).toMatch(/does not report/);
  });

  it("never sends upgrade or a flashing command", async () => {
    const transport = multispeqConsole();
    driver.initialize(transport);

    await writeCalibrationBlocks(driver, "multispeq", MULTISPEQ_SPAD_BLOCKS, noSleep);

    expect(transport.sent.some((line) => /upgrade|1078/.test(line))).toBe(false);
  });
});

describe("writeCalibrationBlocks to an Ambit's PAR slope and intercept", () => {
  let driver: AmbitDriver;

  beforeEach(() => {
    vi.useRealTimers();
    driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
    vi.spyOn(driver, "readDeviceState").mockRejectedValue(NO_STATE);
  });

  it("reads the pair before writing, writes both, and reads them back from get_spec_cal", async () => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "ambit", AMBIT_TIER3_BLOCKS, noSleep);

    expect(results.par).toMatchObject({ verified: true });
    expect(transport.sent).toEqual([
      "get_spec_cal",
      "set_par_slope,1.052300",
      "set_par_icept,-0.480000",
      "get_spec_cal",
    ]);
    expect(results.par.exchanges.map(({ command }) => command)).toEqual(transport.sent);
    expect(transport.state).toMatchObject({ parSlope: 1.0523, parIntercept: -0.48 });
  });

  it.each([
    ["a slope of zero", { slope: 0, intercept: 0 }, /"par.slope" goes on the wire as 0.000000/],
    ["a negative slope", { slope: -1.2, intercept: 0 }, /PAR slope in \(0, 100\]/],
    ["a slope over 100", { slope: 100.000001, intercept: 0 }, /as 100.000001/],
    ["a slope that rounds to zero on the wire", { slope: 4e-7, intercept: 0 }, /as 0.000000/],
    ["a slope that is not a number", { slope: Number.NaN, intercept: 0 }, /as NaN/],
    ["an intercept over 500", { slope: 1, intercept: 500.000001 }, /PAR intercept within ±500/],
    [
      "an intercept under -500",
      { slope: 1, intercept: -512.5 },
      /"par.intercept" goes on the wire/,
    ],
  ])("refuses %s before sending anything", async (_case, coefficients, error) => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients } },
      noSleep,
    );

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toMatch(error);
    expect(transport.sent).toEqual([]);
  });

  it("takes a slope of exactly 100 and an intercept of exactly -500, the firmware's own bounds", async () => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients: { slope: 100, intercept: -500 } } },
      noSleep,
    );

    expect(results.par).toMatchObject({ verified: true });
  });

  it.each([
    ["rejected", "PAR slope rejected"],
    ["a failed store", "PAR slope save failed: ESP_ERR_NVS_NOT_ENOUGH_SPACE"],
  ])(
    "counts a slope the unit answered with %s as not written, and writes the pair back",
    async (_case, answer) => {
      const transport = ambitConsole({
        set_par_slope: (line, previousSends) => {
          if (previousSends === 0) {
            return `${answer}\n`;
          }
          transport.state.parSlope = Number(line.split(",")[1]);
          return "PAR slope saved and verified\n";
        },
      });
      await driver.initialize(transport);

      const { results } = await writeCalibrationBlocks(
        driver,
        "ambit",
        AMBIT_TIER3_BLOCKS,
        noSleep,
      );

      expect(results.par.verified).toBe(false);
      expect(results.par.error).toBe(
        `Device did not confirm "par.slope": replied ${JSON.stringify(answer)}; what the device held before ("par.slope" 1.000000, "par.intercept" 0.000000) was written back and read back`,
      );
      expect(transport.sent).toEqual([
        "get_spec_cal",
        "set_par_slope,1.052300",
        "set_par_slope,1.000000",
        "set_par_icept,0.000000",
        "get_spec_cal",
      ]);
    },
  );

  it("writes the previous pair back when the unit reads back other values", async () => {
    const transport = ambitConsole({
      get_spec_cal: (_line, previousSends) =>
        ambitSpecCal(
          previousSends === 1 ? { ...transport.state, parSlope: 1.06 } : transport.state,
        ),
    });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "ambit", AMBIT_TIER3_BLOCKS, noSleep);

    expect(results.par).toMatchObject({
      verified: false,
      error:
        'Device holds 1.06 for "par.slope" after writing 1.052300; what the device held before ("par.slope" 1.000000, "par.intercept" 0.000000) was written back and read back',
      earlierValues: "putBack",
    });
    expect(transport.sent).toEqual([
      "get_spec_cal",
      "set_par_slope,1.052300",
      "set_par_icept,-0.480000",
      "get_spec_cal",
      "set_par_slope,1.000000",
      "set_par_icept,0.000000",
      "get_spec_cal",
    ]);
    expect(results.par.exchanges.map(({ command }) => command)).toEqual(transport.sent);
    expect(transport.state).toMatchObject({ parSlope: 1, parIntercept: 0 });
  });

  it("says so when the previous pair did not read back either", async () => {
    const transport = ambitConsole({
      get_spec_cal: (_line, previousSends) =>
        ambitSpecCal(
          previousSends === 0 ? transport.state : { ...transport.state, parIntercept: 3.5 },
        ),
    });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "ambit", AMBIT_TIER3_BLOCKS, noSleep);

    expect(results.par.error).toBe(
      'Device holds 3.5 for "par.intercept" after writing -0.480000; writing back what the device held before failed: Device holds 3.5 for "par.intercept" after writing 0.000000',
    );
    expect(writeReach(results)).toBe("unverified");
  });

  it("counts a gain sent before the pair failed, which writing the pair back leaves on the unit", async () => {
    const transport = ambitConsole({
      set_par_slope: (_line, previousSends) =>
        previousSends === 0 ? "PAR slope rejected\n" : "PAR slope saved and verified\n",
    });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients: { spec: 1.1893, slope: 1.0523, intercept: -0.48 } } },
      noSleep,
    );

    expect(results.par.error).toMatch(/was written back and read back$/);
    expect(results.par.earlierValues).toBe("notPutBack");
    expect(writeReach(results)).toBe("unverified");
  });

  it("writes nothing when it cannot read what the unit holds first", async () => {
    const transport = ambitConsole({ get_spec_cal: "BAD COMMAND\n" });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(driver, "ambit", AMBIT_TIER3_BLOCKS, noSleep);

    expect(results.par).toMatchObject({
      verified: false,
      error:
        'Could not read what the device holds for "par" before writing, so nothing was written: Ambit rejected the command: get_spec_cal',
    });
    expect(transport.sent).toEqual(["get_spec_cal"]);
  });

  // |held - written| <= 1e-4 * max(1, |written|).
  it.each([
    [
      "a slope just inside 1e-4 of itself",
      { slope: 2.5, intercept: 1 },
      { parSlope: 2.50024 },
      true,
    ],
    ["a slope past that", { slope: 2.5, intercept: 1 }, { parSlope: 2.5003 }, false],
    [
      "an intercept near zero just inside 1e-4",
      { slope: 1, intercept: 0.00002 },
      { parIntercept: 0.000115 },
      true,
    ],
    [
      "an intercept near zero past 1e-4",
      { slope: 1, intercept: 0.00002 },
      { parIntercept: 0.00013 },
      false,
    ],
  ])("holds %s to 1e-4 of max(1, written)", async (_case, coefficients, held, verified) => {
    const transport = ambitConsole({
      get_spec_cal: (_line, previousSends) =>
        ambitSpecCal(previousSends === 1 ? { ...transport.state, ...held } : transport.state),
    });
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients } },
      noSleep,
    );

    expect(results.par.verified).toBe(verified);
  });

  // The gain stays for units before 1.2.0, read back from the boot dump as before.
  it("writes a gain and the pair in one block, each read back from where the unit reports it", async () => {
    const transport = ambitConsole();
    await driver.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      driver,
      "ambit",
      { par: { coefficients: { spec: 1.1893, slope: 1.0523, intercept: -0.48 } } },
      noSleep,
    );

    expect(results.par).toMatchObject({ verified: true });
    expect(transport.sent).toEqual([
      "get_spec_cal",
      "set_spec, 1.1893",
      "set_par_slope,1.052300",
      "set_par_icept,-0.480000",
      "get_spec_cal",
      "reboot",
    ]);
  });
});

describe("a write the port is pulled out of", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.setConfig({ testTimeout: 20_000 });
  });

  it("ends with what was sent and the command the closed port refused", async () => {
    const transport = miniparConsole();
    const minipar = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    minipar.initialize(transport);
    const sleep = vi
      .fn<(ms: number) => Promise<void>>()
      .mockResolvedValue(undefined)
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => minipar.destroy());

    const { results, postInfo } = await writeCalibrationBlocks(minipar, "minipar", MINIPAR_BLOCKS, {
      sleep,
    });

    expect(results.par.verified).toBe(false);
    expect(results.par.error).toContain("not initialized");
    expect(results.par.error).toContain("writing back what the device held before failed");
    expect(
      results.par.exchanges.map(({ command, reply }) => ({ command, isAnswered: reply !== null })),
    ).toEqual([
      { command: "get_cal_par", isAnswered: true },
      { command: "cal_par_slope,0.96", isAnswered: true },
      { command: "cal_par_intercept,-1.08", isAnswered: false },
      { command: "cal_par_slope,1", isAnswered: false },
    ]);
    expect(results.par.exchanges[2].error).toContain("not initialized");
    expect(Object.values(results).every(({ verified }) => !verified)).toBe(true);
    expect(postInfo).toBeUndefined();
  });

  it("ends with the blocks unverified when it was pulled before their one read-back", async () => {
    const transport = ambitConsole();
    const ambit = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
    await ambit.initialize(transport);

    const { results } = await writeCalibrationBlocks(
      ambit,
      "ambit",
      { par: AMBIT_BLOCKS.par },
      { sleep: () => ambit.destroy() },
    );

    expect(results.par.verified).toBe(false);
    expect(results.par.exchanges.map(({ command }) => command)).toEqual([
      "set_spec, 1.1893",
      "reboot",
    ]);
    expect(results.par.exchanges[1].error).toContain("not initialized");
  });
});

describe("what the unit reports after a write", () => {
  const { par, led } = AMBIT_BLOCKS;
  let ambit: AmbitDriver;

  beforeEach(() => {
    vi.useRealTimers();
    vi.setConfig({ testTimeout: 20_000 });
    ambit = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
  });

  it("takes an Ambit's from the dump the write read back, not a second restart", async () => {
    const transport = ambitConsole();
    await ambit.initialize(transport);

    const { postInfo } = await writeCalibrationBlocks(ambit, "ambit", { par }, noSleep);

    expect(postInfo).toMatchObject({ coefficients: { spec: 1.1893 } });
    expect(transport.sent.filter((command) => command === "reboot")).toHaveLength(1);
  });

  it("leaves it out when the read-back restart failed, and does not restart the unit again", async () => {
    const transport = ambitConsole({ reboot: "BAD COMMAND\n" });
    await ambit.initialize(transport);

    const { postInfo } = await writeCalibrationBlocks(ambit, "ambit", { par }, noSleep);

    expect(postInfo).toBeUndefined();
    expect(transport.sent.filter((command) => command === "reboot")).toHaveLength(1);
  });

  it("restarts an Ambit for it when the write reached no read-back", async () => {
    const transport = ambitConsole({
      set_spec: "Spec out of range\n",
      set_act: "Act out of range\n",
    });
    await ambit.initialize(transport);

    const { results, postInfo } = await writeCalibrationBlocks(
      ambit,
      "ambit",
      { par, led },
      noSleep,
    );

    expect(results).toMatchObject({ par: { verified: false }, led: { verified: false } });
    expect(postInfo).toBeDefined();
  });

  it("asks any other unit who it is", async () => {
    const minipar = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500 });
    minipar.initialize(miniparConsole());
    vi.spyOn(minipar, "getDeviceIdentity").mockResolvedValue({
      family: "minipar",
      raw: { version: "1.04" },
    });

    const { postInfo } = await writeCalibrationBlocks(minipar, "minipar", MINIPAR_BLOCKS, noSleep);

    expect(postInfo).toEqual({ version: "1.04" });
  });
});

describe("how far a write got", () => {
  const VERIFIED: CoefficientWriteResult = {
    verified: true,
    exchanges: [{ command: "cal_par_slope,0.96", reply: "0.96" }],
  };
  const CUT: CoefficientWriteResult = {
    verified: false,
    exchanges: [{ command: "cal_par_slope,0.96", reply: null, error: "Driver not initialized" }],
  };
  const NEVER_SENT: CoefficientWriteResult = { verified: false, exchanges: [] };
  const ONLY_ASKED: CoefficientWriteResult = {
    verified: false,
    isUnchanged: true,
    exchanges: [{ command: "get_cal_par", reply: "???" }],
  };
  const GIVEN_BACK: CoefficientWriteResult = {
    verified: false,
    isUnchanged: true,
    exchanges: [
      { command: "get_cal_par", reply: "slope=1.000000,intercept=0.000000" },
      { command: "cal_par_slope,0.96", reply: null, error: "Command timeout" },
      { command: "cal_par_slope,1", reply: "1.00" },
      { command: "get_cal_par", reply: "slope=1.000000,intercept=0.000000" },
    ],
  };

  it.each([
    { reach: "written", results: { par: VERIFIED, spec: VERIFIED }, mayHoldPart: false },
    { reach: "partlyWritten", results: { par: VERIFIED, spec: CUT }, mayHoldPart: true },
    { reach: "unverified", results: { par: CUT, spec: NEVER_SENT }, mayHoldPart: true },
    { reach: "partlySent", results: { par: VERIFIED, spec: NEVER_SENT }, mayHoldPart: false },
    { reach: "notWritten", results: { par: NEVER_SENT, spec: NEVER_SENT }, mayHoldPart: false },
    { reach: "notWritten", results: { par: ONLY_ASKED, spec: NEVER_SENT }, mayHoldPart: false },
    { reach: "notWritten", results: { par: GIVEN_BACK, spec: NEVER_SENT }, mayHoldPart: false },
    { reach: "partlySent", results: { par: ONLY_ASKED, spec: VERIFIED }, mayHoldPart: false },
  ])("is $reach", ({ reach, results, mayHoldPart }) => {
    expect(writeReach(results)).toBe(reach);
    expect(mayHoldPartOfWrite(writeReach(results))).toBe(mayHoldPart);
  });

  it("leaves a block the next write did not touch as the one before it left it", () => {
    const cutThenRefused = standingWrites({ par: CUT }, { par: ONLY_ASKED });
    expect(writeReach(cutThenRefused)).toBe("unverified");
    expect(writeReach(standingWrites(cutThenRefused, { par: GIVEN_BACK }))).toBe("unverified");

    expect(writeReach(standingWrites({ par: CUT }, { par: VERIFIED }))).toBe("written");
    expect(writeReach(standingWrites({ par: VERIFIED }, { par: CUT }))).toBe("unverified");
    expect(writeReach(standingWrites(null, { par: ONLY_ASKED }))).toBe("notWritten");
  });

  it("is worth another try wherever the unit was reached and the block not verified", () => {
    expect(isWorthWritingAgain({ par: VERIFIED, spec: CUT })).toBe(true);
    expect(isWorthWritingAgain({ par: ONLY_ASKED })).toBe(true);
    expect(isWorthWritingAgain({ par: GIVEN_BACK })).toBe(true);
    expect(isWorthWritingAgain({ par: VERIFIED, spec: NEVER_SENT })).toBe(false);
  });
});
