import { describe, it, expect, vi, beforeEach } from "vitest";

import { DEFAULT_MAX_BUFFER_SIZE } from "../driver-base.ts";
import {
  LIT_POINT,
  SATURATED_POINT,
  specRawPayload,
  specRawReplyFrame,
} from "../testing/ambit-spec-raw-frame.ts";
import type { MockTransport } from "../testing/mock-transport.ts";
import { createMockTransport } from "../testing/mock-transport.ts";
import { AMBIT_BASELINE_SAVED } from "./commands.ts";
import { AmbitDriver } from "./driver.ts";

const HELLO_REPLY = "NEW Name Here Ready\n";

/** Reply table keyed by the exact payload sent; missing entries stay silent. */
function tableTransport(table: Partial<Record<string, string | string[]>>): MockTransport {
  const transport = createMockTransport();
  vi.mocked(transport.send).mockImplementation((payload: string) => {
    const reply = table[payload];
    if (reply !== undefined) {
      const chunks = Array.isArray(reply) ? reply : [reply];
      setTimeout(() => {
        for (const chunk of chunks) transport.simulateData(chunk);
      }, 0);
    }
    return Promise.resolve();
  });
  return transport;
}

/**
 * Delivers a reply in pieces a gap apart, as a device that pauses mid-reply does.
 * The gap is longer than the quiet window, so anything that leans on the window
 * instead of the reply's own terminator comes back holding only the first piece.
 */
const PACED_GAP_MS = 60;

function pacedTransport(table: Partial<Record<string, string[]>>): MockTransport {
  const transport = createMockTransport();
  vi.mocked(transport.send).mockImplementation((payload: string) => {
    const chunks = table[payload];
    if (chunks !== undefined) {
      chunks.forEach((chunk, index) => {
        setTimeout(() => transport.simulateData(chunk), index * PACED_GAP_MS);
      });
    }
    return Promise.resolve();
  });
  return transport;
}

/** Fast windows so quiet-window waits do not slow the suite down. */
function fastDriver(): AmbitDriver {
  return new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
}

describe("AmbitDriver", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("wakes the device during initialize and exposes the ambit family", async () => {
    const transport = tableTransport({ "hello\n": HELLO_REPLY });
    const driver = fastDriver();
    await driver.initialize(transport);

    expect(driver.family).toBe("ambit");
    expect(vi.mocked(transport.send).mock.calls[0][0]).toBe("hello\n");
  });

  it("keeps initialization best-effort when every wake attempt times out", async () => {
    vi.useFakeTimers();
    const logger = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    };
    const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 60 }, logger);
    const initialize = driver.initialize(tableTransport({}));

    await vi.runAllTimersAsync();
    await initialize;

    expect(logger.warn).toHaveBeenCalledWith("Ambit wake handshake failed during initialize");
  });

  it("discards an oversized receive buffer and emits its size", async () => {
    const transport = tableTransport({ "hello\n": HELLO_REPLY });
    const driver = fastDriver();
    const overflow = vi.fn();
    driver.on("bufferOverflow", overflow);
    await driver.initialize(transport);

    transport.simulateData("x".repeat(DEFAULT_MAX_BUFFER_SIZE + 1));

    expect(overflow).toHaveBeenCalledWith({ discardedBytes: DEFAULT_MAX_BUFFER_SIZE + 1 });
  });

  it("keeps a reply whose line broke only while the unit was woken for it", async () => {
    const transport = tableTransport({ "hello\n": HELLO_REPLY, "get_par\n": "402.12\n" });
    const driver = fastDriver();
    await driver.initialize(transport);
    const answer = vi.mocked(transport.send).getMockImplementation();
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      if (payload === "hello\n") transport.simulateDataLoss();
      return answer?.(payload) ?? Promise.resolve();
    });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30_000);

    const result = await driver.execute("get_par");

    expect(transport.send).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ success: true, data: { par: 402.12 } });
  });

  it("runs protocol JSON as one write and parses the footer-framed envelope", async () => {
    const protocol = [{ label: "arrun,1,0,2,0,0,9,0,1,0,1" }];
    const envelope =
      '{"device_name":"Ambit","device_version":"1.1.4","device_battery":0,' +
      '"device_firmware":"1.1.4","sample":[{"protocol_id":"NaN","set":[' +
      '{"env":[{"temp_c":23.10}],"s_630":[159,164],"r_630":[4605,4604]}]}]}';
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      [`${JSON.stringify(protocol)}\n`]: [envelope.slice(0, 40), envelope.slice(40), "7A1E3AA1\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<{ sample: { set: unknown[] }[] }>(protocol);

    expect(result.success).toBe(true);
    expect(result.checksum).toBe("7A1E3AA1");
    expect(result.data?.sample[0].set).toHaveLength(1);
    // The protocol went out as ONE write, JSON-serialized.
    expect(transport.send).toHaveBeenCalledWith(`${JSON.stringify(protocol)}\n`);
  });

  it("re-wakes the device before a protocol write after console idle", async () => {
    const protocol = [{ label: "arrun,1,0,2,0,0,9,0,1,0,1" }];
    const envelope = '{"sample":[{"protocol_id":"NaN","set":[{"s_630":[1]}]}]}7A1E3AA1\n';
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      [`${JSON.stringify(protocol)}\n`]: envelope,
    });
    const driver = fastDriver();
    await driver.initialize(transport);
    vi.mocked(transport.send).mockClear();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30_000);

    const result = await driver.execute(protocol);

    expect(result.success).toBe(true);
    expect(vi.mocked(transport.send).mock.calls.map(([payload]) => payload)).toEqual([
      "hello\n",
      `${JSON.stringify(protocol)}\n`,
    ]);
  });

  it("surfaces a footer-less top-level error reply as a protocol failure", async () => {
    const protocol = [{ label: "arrun,1,0" }];
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      [`${JSON.stringify(protocol)}\n`]: '{"error":"json_parse","detail":"InvalidInput"}\n',
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute(protocol);

    expect(result.success).toBe(false);
    expect(result.error?.message).toMatch(/json_parse/);
  });

  it("times out a protocol whose envelope never completes", async () => {
    const protocol = [{ label: "arrun,1,0,2,0,0,9,0,1,0,1" }];
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      [`${JSON.stringify(protocol)}\n`]: '{"sample":[{"set":[', // no footer, ever
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute(protocol, { timeoutMs: 80 });

    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("Response timeout");
  });

  it("parses the two-line get_par reply into par + channels", async () => {
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      "get_par\n": ["123.4\n", "415,388,402,390,377,365,401,388,352,343\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<{ par: number; channels: number[] }>("get_par");
    expect(result.success).toBe(true);
    expect(result.data?.par).toBeCloseTo(123.4);
    expect(result.data?.channels).toHaveLength(10);
  });

  it("parses the tab-separated temp reply", async () => {
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      "temp\n": "23.1\t22.4\t23.0\n",
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<Record<string, number>>("temp");
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ objectC: 23.1, ambientC: 22.4, objectRawC: 23.0 });
  });

  // The device samples for as long as it needs before answering, so the preamble
  // arrives well ahead of the vector. Nothing but the vector may end the wait.
  it("waits past the preamble for the six-channel dark vector", async () => {
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      "baseline,0\n": ["Measuring ADPD baseline\n", "1021,987,1103,954,1200,1015\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<number[]>("baseline,0");

    expect(result.success).toBe(true);
    expect(result.data).toEqual([1021, 987, 1103, 954, 1200, 1015]);
  });

  // Six comma-separated digits are a vector only once the line has ended.
  it("does not read a half-written count as the last channel", async () => {
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      "baseline,0\n": ["1021,987,1103,954,1200,10", "15\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<number[]>("baseline,0");

    expect(result.data).toEqual([1021, 987, 1103, 954, 1200, 1015]);
  });

  // Half a measurement read as a whole one is worse than no measurement.
  it("fails a baseline whose reply never carries six integers", async () => {
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      "baseline,0\n": ["Measuring ADPD baseline\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<number[]>("baseline,0", { timeoutMs: 120 });

    expect(result.success).toBe(false);
    expect(result.error?.message).toContain("timeout");
  });

  it("collects an arrun2 trace to its terminator and parses each channel buffer", async () => {
    // The second line the bench sends carries a trailing space; execute trims the
    // command, so this driver puts a bare comma on the wire. Flagged for the desk run.
    const wire = "arrun2,1,0,2,0,0,5,0,10,150,1,\n,\n";
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      [wire]: [
        "Data:env,Length:3\t23,24,25\n",
        "Data:s_630,Length:4\t159,164,170,171\n",
        "Data sent\n",
      ],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<Record<string, number[]>>(
      "arrun2,1,0,2,0,0,5,0,10,150,1,\n,",
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual({ env: [23, 24, 25], s_630: [159, 164, 170, 171] });
    expect(transport.send).toHaveBeenCalledWith(wire);
  });

  // A buffer shorter than the line says it is would otherwise pass as a good one.
  it("keeps a channel buffer as text when it holds fewer counts than declared", async () => {
    const wire = "arrun2,1,0,2,0,0,5,0,10,150,1,\n,\n";
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      [wire]: ["Data:s_730,Length:5\t159,164\n", "Data sent\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<Record<string, number[] | string>>(
      "arrun2,1,0,2,0,0,5,0,10,150,1,\n,",
    );

    expect(result.data).toEqual({ s_730: "159,164" });
  });

  it("finishes set_currents on its acknowledgement line", async () => {
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      "set_currents,0,0,0,\n": ["Currents ", "set\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<string>("set_currents,0,0,0,");

    expect(result.success).toBe(true);
    expect(result.data).toBe("Currents set");
  });

  it("returns the acknowledgement of a baseline write", async () => {
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      "set_baseline,1021,987,1103,954,1200,1015\n": [
        AMBIT_BASELINE_SAVED.slice(0, 8),
        `${AMBIT_BASELINE_SAVED.slice(8)}\n`,
      ],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<string>("set_baseline,1021,987,1103,954,1200,1015");

    expect(result.success).toBe(true);
    expect(result.data).toBe(AMBIT_BASELINE_SAVED);
  });

  // The one writer that answers, so a refusal has to come back as itself rather
  // than as a timeout the caller is left to interpret. The wording is the device's;
  // only "not the acknowledgement" is established.
  it("returns the refusing line when a baseline write is not acknowledged", async () => {
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      "set_baseline,0,0,0,0,0,0\n": ["Baseline verify failed\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<string>("set_baseline,0,0,0,0,0,0");

    expect(result.success).toBe(true);
    expect(result.data).toBe("Baseline verify failed");
  });

  it("treats a silent set_spec as fire + settle + hello re-verify, in one write", async () => {
    const transport = tableTransport({ "hello\n": HELLO_REPLY });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute("set_spec,1.2340");
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ acknowledged: "set_spec" });
    // Multi-arg command went out as ONE write (firmware arg timeouts are 10ms).
    expect(transport.send).toHaveBeenCalledWith("set_spec,1.2340\n");
  });

  // valid_actinic_coefficient() answers a value it will not store with one line and keeps
  // the old value; the hello that follows still says ready, so only that line tells.
  it("surfaces the firmware's own line when a silent writer is refused", async () => {
    const transport = tableTransport({
      "set_act,0.0100\n": "Actinic coefficient rejected\n",
      "hello\n": HELLO_REPLY,
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute("set_act,0.0100");

    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("Ambit refused set_act: Actinic coefficient rejected");
  });

  // The LED latch prints nothing the host is documented to read, so waiting for a
  // reply would stall every point of a sweep and then fail it.
  // The firmware puts the console in plotting mode, runs the array, and only then prints
  // one line. The run streams while it works and pauses between points, so a quiet window
  // would hand back whatever had arrived so far; nothing but that last line ends the wait.
  // Its argument reader takes ten comma-terminated values, all on the first line, so the
  // second line completes nothing and its exact form never reaches the reader.
  it("waits for the actinic LED run to report that it finished", async () => {
    const wire = "arrun1,1,1,2,0,0,1,0,1,150,1,\n,\n";
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      [wire]: ["4605,4604\n", "4611,4609\n", "Done\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute("arrun1,1,1,2,0,0,1,0,1,150,1,\n,");

    expect(result.success).toBe(true);
    expect(String(result.data)).toContain("Done");
    expect(transport.send).toHaveBeenCalledWith(wire);
  });

  // console_arrunt() prints the error and returns, and the command prints "Done" either way.
  it("fails an actinic run with the line the firmware printed for it, once it has said Done", async () => {
    const wire = "arrun1,1,1,2,0,0,1,0,1,150,1,\n,\n";
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      [wire]: ["4605,4604\n", "ERROR arrun1 -4\r\n", "Done\r\n"],
      "temp\n": ["24.1000\t23.9000\t24.0000\r\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const run = await driver.execute("arrun1,1,1,2,0,0,1,0,1,150,1,\n,");
    const next = await driver.execute("temp");

    expect(run.success).toBe(false);
    expect(run.error?.message).toBe("Ambit could not run arrun1: ERROR arrun1 -4");
    expect(next.data).toEqual({ objectC: 24.1, ambientC: 23.9, objectRawC: 24 });
  });

  it("ends a trace at the firmware's error line, which no Data sent follows", async () => {
    const wire = "arrun2,1,0,2,0,0,5,0,10,150,1,\n,\n";
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      [wire]: ["ERROR arrun2", " -6\r\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute("arrun2,1,0,2,0,0,5,0,10,150,1,\n,", { timeoutMs: 400 });

    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("Ambit could not run arrun2: ERROR arrun2 -6");
  });

  it("ends a baseline at the firmware's failure line, in place of the vector", async () => {
    const transport = pacedTransport({
      "hello\n": [HELLO_REPLY],
      "baseline,0\n": ["Baseline acquisition failed: ", "-3\r\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute("baseline,0", { timeoutMs: 400 });

    expect(result.success).toBe(false);
    expect(result.error?.message).toBe(
      "Ambit could not run baseline: Baseline acquisition failed: -3",
    );
  });

  it("fails a silent writer when the hello re-verify stays silent", async () => {
    const transport = tableTransport({ "hello\n": HELLO_REPLY });
    const driver = fastDriver();
    await driver.initialize(transport);
    // After init, only set_name's verify hello goes unanswered.
    vi.mocked(transport.send).mockImplementation(() => Promise.resolve());

    const result = await driver.execute("set_name,bench-3");
    expect(result.success).toBe(false);
    expect(result.error?.message).toMatch(/Response timeout|did not acknowledge/);
  });

  it("fails a silent writer when hello replies without the ready sentinel", async () => {
    const transport = createMockTransport();
    let helloCalls = 0;
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      if (payload === "hello\n") {
        const reply = helloCalls++ === 0 ? HELLO_REPLY : "awake\n";
        setTimeout(() => transport.simulateData(reply), 0);
      }
      return Promise.resolve();
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute("set_name,bench-3");

    expect(result.success).toBe(false);
    expect(result.error?.message).toMatch(/did not acknowledge set_name/);
  });

  it("surfaces BAD COMMAND as a command error", async () => {
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      "frobnicate\n": "BAD COMMAND\n",
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute("frobnicate");
    expect(result.success).toBe(false);
    expect(result.error?.message).toMatch(/rejected/);
  });

  it("strips non-ASCII idle bytes from replies", async () => {
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      "check\n": "ÿOK sensors\n",
    });
    const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
    await driver.initialize(transport);

    const result = await driver.execute<string>("check", { timeoutMs: 500 });
    expect(result.success).toBe(true);
    expect(result.data).toBe("OK sensors");
  });

  it("runs the wake handshake again after the console has idled", async () => {
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      "temp\n": "23.1\t22.4\t23.0\n",
    });
    const driver = fastDriver();
    await driver.initialize(transport);
    vi.mocked(transport.send).mockClear();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30_000);

    const result = await driver.execute("temp");

    expect(result.success).toBe(true);
    expect(vi.mocked(transport.send).mock.calls.map(([payload]) => payload)).toEqual([
      "hello\n",
      "temp\n",
    ]);
  });

  it("returns a partial unframed reply at the overall timeout", async () => {
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      "check\n": "partial diagnostics",
    });
    const driver = new AmbitDriver({ quietWindowMs: 1_000, timeoutMs: 60 });
    await driver.initialize(transport);

    const result = await driver.execute<string>("check", { timeoutMs: 60 });

    expect(result).toEqual({ success: true, data: "partial diagnostics" });
  });

  it("does not expose the firmware's hardcoded hello placeholder as a device name", async () => {
    const transport = tableTransport({ "hello\n": HELLO_REPLY });
    const driver = fastDriver();
    await driver.initialize(transport);

    const identity = await driver.getDeviceIdentity();
    expect(identity).toEqual({ family: "ambit", raw: { helloReply: HELLO_REPLY.trim() } });
  });

  it("clears buffered state and disconnects when destroyed", async () => {
    const transport = tableTransport({ "hello\n": HELLO_REPLY });
    const driver = fastDriver();
    await driver.initialize(transport);

    await driver.destroy();

    expect(transport.disconnect).toHaveBeenCalledOnce();
    await expect(driver.execute("hello")).rejects.toThrow(/not initialized/);
  });

  it("times out with an error when a reply-carrying command stays silent", async () => {
    const transport = tableTransport({ "hello\n": HELLO_REPLY });
    const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 60 });
    await driver.initialize(transport);

    const result = await driver.execute("temp");
    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("Response timeout");
  });
});

describe("AmbitDriver sensor_id", () => {
  // The firmware nests its eFuse MAC as sample[].set[].sensor_id and never
  // emits a top-level device_id, so the platform saw only the transient
  // USB id until the driver lifted it.
  const TRACE =
    '{"device_name":"Ambit","device_firmware":"1.1.4","sample":[{"protocol_id":"NaN","set":[' +
    '{"par_raw":11.35},{"schema":"ambit.trace/3","sensor_id":"10:91:A8:4F:53:48"}]}]}';

  it("lifts the trace sensor_id into device_id and reports it as the identity", async () => {
    const protocol = [{ label: "arrun,1,0,2,0,0,9,0,1,0,1" }];
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      [`${JSON.stringify(protocol)}\n`]: [TRACE, "7A1E3AA1\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<{ device_id?: string }>(protocol);

    expect(result.success).toBe(true);
    expect(result.data?.device_id).toBe("10:91:A8:4F:53:48");
  });

  describe("boot dump", () => {
    const BOOT_DUMP = [
      "rst:0x1 boot:0x13",
      "ADPD Found, chip version: 192",
      "Calibration: ADPD: 1021\t987\t1103\t954\t1200\t1015",
      "Calibration: Name:AmbitV004 Actinic:0.2412 Spec:1.1893 Emit:0.9910",
      "FW: MAC:A0:B1:C2:D3:E4:F5\tSize:1245184\tDate:Mar  5 2026",
      "FW: 1.1.3",
      "",
    ].join("\n");

    it("reads identity and stored coefficients from the reboot dump", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "reboot\n": BOOT_DUMP });
      const driver = fastDriver();
      await driver.initialize(transport);

      const info = await driver.readDeviceInfo();

      expect(info?.mac).toBe("A0:B1:C2:D3:E4:F5");
      expect(info?.firmwareVersion).toBe("1.1.3");
      expect(info?.lightSlope).toBeCloseTo(1.1893, 4);
      expect(info?.adpdCalibration).toEqual([1021, 987, 1103, 954, 1200, 1015]);
    });

    // getDeviceIdentity() can only report a MAC once a measurement has carried
    // the trace's sensor_id; the dump is how a bench session gets it up front.
    it("resolves a hardware identity the hello reply cannot supply", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "reboot\n": BOOT_DUMP });
      const driver = fastDriver();
      await driver.initialize(transport);

      const beforeDump = await driver.getDeviceIdentity();
      expect(beforeDump.deviceId).toBeUndefined();

      const identity = await driver.getDeviceIdentityFromBootDump();

      expect(identity.family).toBe("ambit");
      expect(identity.deviceId).toBe("A0:B1:C2:D3:E4:F5");
      expect((await driver.getDeviceIdentity()).deviceId).toBe("A0:B1:C2:D3:E4:F5");
    });

    it("leaves the device id unset when the dump carries no MAC line", async () => {
      const transport = tableTransport({
        "hello\n": HELLO_REPLY,
        "reboot\n": "Calibration: Name:AmbitV004 Spec:1.1893\nFW: 1.1.3\n",
      });
      const driver = fastDriver();
      await driver.initialize(transport);

      const identity = await driver.getDeviceIdentityFromBootDump();

      expect(identity.deviceId).toBeUndefined();
      expect(identity.raw.firmwareVersion).toBe("1.1.3");
    });

    // "The port died" and "the dump was truncated" need different handling at
    // the bench, so a failed command must not read as an empty device.
    // A break can come with a zero byte of its own ahead of the unit's text.
    it("reads the dump of a restart that broke the line before the unit printed", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY });
      const driver = fastDriver();
      await driver.initialize(transport);
      vi.mocked(transport.send).mockImplementation(() => {
        setTimeout(() => {
          transport.simulateData("\0");
          transport.simulateDataLoss();
          transport.simulateData(BOOT_DUMP);
        }, 0);
        return Promise.resolve();
      });

      await expect(driver.readDeviceInfo()).resolves.toMatchObject({ mac: "A0:B1:C2:D3:E4:F5" });
    });

    it("refuses a dump the line lost part of", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY });
      const driver = fastDriver();
      await driver.initialize(transport);
      vi.mocked(transport.send).mockImplementation(() => {
        setTimeout(() => {
          transport.simulateData(BOOT_DUMP.slice(0, 40));
          transport.simulateDataLoss();
          transport.simulateData(BOOT_DUMP.slice(41));
        }, 0);
        return Promise.resolve();
      });

      await expect(driver.readDeviceInfo()).rejects.toThrow("The serial line lost data");
    });

    it("throws when the reboot command itself fails", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY });
      const driver = fastDriver();
      await driver.initialize(transport);
      vi.mocked(transport.send).mockRejectedValue(new Error("port closed"));

      await expect(driver.readDeviceInfo()).rejects.toThrow(/port closed/);
    });

    it("reports an invalid dump rather than inventing coefficients", async () => {
      const transport = tableTransport({
        "hello\n": HELLO_REPLY,
        "reboot\n": "rst:0x1 boot:0x13\n",
      });
      const driver = fastDriver();
      await driver.initialize(transport);

      const info = await driver.readDeviceInfo();

      expect(info).toBeNull();
    });
  });

  describe("stored configuration", () => {
    const BOOT_DUMP = [
      "rst:0x1 boot:0x13",
      "Calibration: ADPD: 1021\t987\t1103\t954\t1200\t1015",
      "Calibration: Name:Ambit 01\tActinic:0.2412\tSpec:1.1893\tEmit:0.9910",
      "FW: MAC:f5e4d3c2b1a0\tSize:1245184\tDate:Mar  5 2026",
      "FW: 1.1.3",
      "",
    ].join("\n");

    const SPEC_CAL = [
      "spec_offset:0,0.5,1",
      "spec_sens:1,1.25,2",
      "par_weight:0.1,0.2,0.3",
      "par_slope:1.05",
      "par_intercept:-0.25",
      "",
    ].join("\n");

    it("reads the spectral calibration as printed", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "get_spec_cal\n": SPEC_CAL });
      const driver = fastDriver();
      await driver.initialize(transport);

      expect(await driver.readSpectralCalibration()).toEqual({
        reported: true,
        values: {
          spec_offset: [0, 0.5, 1],
          spec_sens: [1, 1.25, 2],
          par_weight: [0.1, 0.2, 0.3],
          par_slope: 1.05,
          par_intercept: -0.25,
        },
      });
    });

    // v1.1.4 predates the command; its units stay usable and say nothing about it.
    it("reports no spectral calibration where the firmware does not know the command", async () => {
      const transport = tableTransport({
        "hello\n": HELLO_REPLY,
        "get_spec_cal\n": "BAD COMMAND\n",
      });
      const driver = fastDriver();
      await driver.initialize(transport);

      expect(await driver.readSpectralCalibration()).toEqual({ reported: false });
    });

    it("refuses a spectral calibration that arrived cut short", async () => {
      const transport = tableTransport({
        "hello\n": HELLO_REPLY,
        "get_spec_cal\n": "spec_offset:0,0.5,1\nspec_sens:1,\n",
      });
      const driver = fastDriver();
      await driver.initialize(transport);

      await expect(driver.readSpectralCalibration()).rejects.toThrow(/could not be read/);
    });

    it("restarts the unit for its dump, then reads the spectral calibration", async () => {
      const transport = tableTransport({
        "hello\n": HELLO_REPLY,
        "reboot\n": BOOT_DUMP,
        "get_spec_cal\n": "BAD COMMAND\n",
      });
      const driver = fastDriver();
      await driver.initialize(transport);

      const state = await driver.readDeviceState();

      expect(state).toMatchObject({
        family: "ambit",
        mac: "f5e4d3c2b1a0",
        name: "Ambit 01",
        firmwareVersion: "1.1.3",
        spectralCalibration: { reported: false },
      });
      expect(vi.mocked(transport.send).mock.calls.map(([payload]) => payload)).toEqual([
        "hello\n",
        "reboot\n",
        "get_spec_cal\n",
      ]);
    });

    // The dump's MAC is byte-reversed against INFO's, so it never names the unit.
    it("leaves the unit's identity alone", async () => {
      const transport = tableTransport({
        "hello\n": HELLO_REPLY,
        "reboot\n": BOOT_DUMP,
        "get_spec_cal\n": SPEC_CAL,
      });
      const driver = fastDriver();
      await driver.initialize(transport);

      await driver.readDeviceState();

      expect((await driver.getDeviceIdentity()).deviceId).toBeUndefined();
    });

    it("reads a dump the caller already holds without restarting the unit", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "get_spec_cal\n": SPEC_CAL });
      const driver = fastDriver();
      await driver.initialize(transport);

      const state = await driver.readDeviceState(BOOT_DUMP);

      expect(state.name).toBe("Ambit 01");
      expect(state.spectralCalibration).toMatchObject({ reported: true });
      expect(vi.mocked(transport.send).mock.calls.map(([payload]) => payload)).not.toContain(
        "reboot\n",
      );
    });

    it("keeps the dump, incomplete, when the spectral read fails", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "get_spec_cal\n": "garbled\n" });
      const driver = fastDriver();
      await driver.initialize(transport);

      const state = await driver.readDeviceState(BOOT_DUMP);

      expect(state.name).toBe("Ambit 01");
      expect(state.isComplete).toBe(false);
    });

    it("fails with a message when the unit printed nothing after restarting", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "reboot\n": "rst:0x1\n" });
      const driver = fastDriver();
      await driver.initialize(transport);

      await expect(driver.readDeviceState()).rejects.toThrow(/no configuration/);
    });
  });

  describe("name", () => {
    const named = (name: string) =>
      `Calibration: Name:${name}\tActinic:0.2412\tSpec:1.1893\tEmit:0.9910\nFW: 1.1.3\n`;

    function sentCommands(transport: MockTransport): string[] {
      return vi.mocked(transport.send).mock.calls.map(([payload]) => payload);
    }

    // The Connect step already restarted the unit for its configuration.
    it("takes the current name from the boot dump already read", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "reboot\n": named("Ambit 01") });
      const driver = fastDriver();
      await driver.initialize(transport);
      await driver.readDeviceInfo();

      expect(await driver.currentName()).toBe("Ambit 01");
      expect(sentCommands(transport).filter((payload) => payload === "reboot\n")).toHaveLength(1);
    });

    it("restarts the unit for its current name when no dump was read", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "reboot\n": named("Ambit 01") });
      const driver = fastDriver();
      await driver.initialize(transport);

      expect(await driver.currentName()).toBe("Ambit 01");
      expect(sentCommands(transport)).toContain("reboot\n");
    });

    // A written name only reaches the dump after a restart, so the readback never reuses one.
    it("restarts the unit to read the name back", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "reboot\n": named("Ambit 07") });
      const driver = fastDriver();
      await driver.initialize(transport);
      await driver.readDeviceInfo();

      expect(await driver.readName()).toBe("Ambit 07");
      expect(sentCommands(transport).filter((payload) => payload === "reboot\n")).toHaveLength(2);
    });

    it("wakes and reads back the seeded Ambit's name whole, brackets and all", async () => {
      const transport = tableTransport({
        "hello\n": "NEW [Seed] Ambit 1 Ready FW:1.1.4\n",
        "reboot\n": `NEW [Seed] Ambit 1 Ready\n${named("[Seed] Ambit 1")}`,
      });
      const driver = fastDriver();
      await driver.initialize(transport);

      expect(await driver.readName()).toBe("[Seed] Ambit 1");
    });

    // The unit may hold the new name by now, so the old one must not come back as current.
    it("forgets the name it booted with once a restart yields no usable dump", async () => {
      const table: Partial<Record<string, string>> = {
        "hello\n": HELLO_REPLY,
        "reboot\n": named("Ambit 01"),
      };
      const transport = tableTransport(table);
      const driver = fastDriver();
      await driver.initialize(transport);
      await driver.readDeviceInfo();
      table["reboot\n"] = "rst:0x1 boot:0x13\n";

      expect(await driver.readName()).toBeUndefined();
      expect(await driver.currentName()).toBeUndefined();
      expect(sentCommands(transport).filter((payload) => payload === "reboot\n")).toHaveLength(3);
    });

    it("forgets the name it booted with once a restart fails", async () => {
      const transport = tableTransport({ "hello\n": HELLO_REPLY, "reboot\n": named("Ambit 01") });
      const driver = fastDriver();
      await driver.initialize(transport);
      await driver.readDeviceInfo();
      vi.mocked(transport.send).mockRejectedValue(new Error("port closed"));

      await expect(driver.readName()).rejects.toThrow(/port closed/);
      await expect(driver.currentName()).rejects.toThrow(/port closed/);
    });
  });

  it("leaves a firmware-supplied device_id alone", async () => {
    const protocol = [{ label: "arrun,1,0,2,0,0,9,0,1,0,1" }];
    const withDeviceId = TRACE.replace('"device_name"', '"device_id":"FW-SET","device_name"');
    const transport = tableTransport({
      "hello\n": HELLO_REPLY,
      [`${JSON.stringify(protocol)}\n`]: [withDeviceId, "7A1E3AA1\n"],
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<{ device_id?: string }>(protocol);

    expect(result.data?.device_id).toBe("FW-SET");
  });
});

describe("AmbitDriver cmd 35", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  const SPEC_RAW_REQUEST = [0xa0, 35, 0, 0, 0, 0, 0, 0, 0];

  /** Text replies from the table; each binary frame sent gets the next chunk list. */
  function binaryTransport(
    table: Partial<Record<string, string>>,
    binaryReplies: Uint8Array[][],
  ): MockTransport {
    const transport = tableTransport(table);
    vi.mocked(transport.sendBytes).mockImplementation(() => {
      const chunks = binaryReplies.shift() ?? [];
      chunks.forEach((chunk, index) => {
        setTimeout(() => transport.simulateBytes(chunk), index * 5);
      });
      return Promise.resolve();
    });
    return transport;
  }

  it("sends the binary frame and decodes the reading on the text session", async () => {
    const frame = specRawReplyFrame(specRawPayload(LIT_POINT));
    const transport = binaryTransport({ "hello\n": HELLO_REPLY }, [[frame]]);
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<{ par_tier2: number; raw: number[] }>("get_spec_raw");

    expect(result.success).toBe(true);
    expect(result.data?.par_tier2).toBe(398.25);
    expect(result.data?.raw).toEqual(LIT_POINT.raw);
    expect([...vi.mocked(transport.sendBytes).mock.calls[0][0]]).toEqual(SPEC_RAW_REQUEST);
  });

  it("joins a reading split across chunks and skips the text printed ahead of it", async () => {
    const frame = specRawReplyFrame(specRawPayload(SATURATED_POINT));
    const log = new TextEncoder().encode("I (412) as7341: measured\n");
    const transport = binaryTransport({ "hello\n": HELLO_REPLY }, [
      [log, frame.subarray(0, 7), frame.subarray(7, 50), frame.subarray(50)],
    ]);
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute<{ sat_mask: number; flags: number }>("get_spec_raw");

    expect(result.data).toMatchObject({ sat_mask: 1 << 9, flags: 1 });
  });

  it("leaves no byte of the reading for the next text command to read as its reply", async () => {
    // Bytes of a float that happen to be printable, the way a payload can decode as text. The
    // frame's end byte opens a UTF-8 sequence, so the decoder hands it out as U+FFFD at the
    // head of the next reply.
    const frame = specRawReplyFrame(
      specRawPayload({ ...LIT_POINT, par: 1.8371863922478115e25, parTier2: 3.2e-4 }),
    );
    const transport = binaryTransport({ "hello\n": HELLO_REPLY }, [[frame]]);
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      const reply = payload === "temp\n" ? "23.10\t22.80\t23.05\n" : HELLO_REPLY;
      setTimeout(() => transport.simulateBytes(new TextEncoder().encode(reply)), 0);
      return Promise.resolve();
    });
    const driver = fastDriver();
    await driver.initialize(transport);

    await driver.execute("get_spec_raw");
    const result = await driver.execute("temp");

    expect(result.data).toEqual({ objectC: 23.1, ambientC: 22.8, objectRawC: 23.05 });
  });

  it("refuses the 32-byte answer of firmware from before the three-tier rewrite", async () => {
    const legacy = new Uint8Array(32);
    legacy[0] = 1;
    const transport = binaryTransport({ "hello\n": HELLO_REPLY }, [[specRawReplyFrame(legacy)]]);
    const driver = fastDriver();
    await driver.initialize(transport);

    const result = await driver.execute("get_spec_raw");

    expect(result.success).toBe(false);
    expect(result.error?.message).toContain("predates the three-tier rewrite");
  });

  it("fails when the unit answers nothing, as firmware without cmd 35 does", async () => {
    const transport = binaryTransport({ "hello\n": HELLO_REPLY }, [[]]);
    const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 80 });
    await driver.initialize(transport);

    const result = await driver.execute("get_spec_raw");

    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("The Ambit did not answer cmd 35 in time");
  });

  it("refuses cmd 35 on a connection that carries only text", async () => {
    const {
      sendBytes: _sendBytes,
      onBytesReceived: _onBytes,
      ...textOnly
    } = tableTransport({
      "hello\n": HELLO_REPLY,
    });
    const driver = fastDriver();
    await driver.initialize(textOnly);

    const result = await driver.execute("get_spec_raw");

    expect(result.error?.message).toBe(
      "This connection carries only text, so the Ambit's cmd 35 cannot be read",
    );
  });
});
