import { describe, expect, it, vi } from "vitest";

import { DEFAULT_MAX_BUFFER_SIZE } from "../../driver/driver-base.ts";
import type { MockTransport } from "../../driver/testing/mock-transport.ts";
import { createMockTransport } from "../../driver/testing/mock-transport.ts";
import { MicroPythonParReference } from "./instrument.ts";

// As the REPL prints it: a line break ahead of the banner, then the raw prompt.
const RAW_BANNER = "\r\nraw REPL; CTRL-B to exit\r\n>";

// What a soft reboot prints, in the bursts a board sends it in.
const REBOOT_BANNER = ["MPY: soft reboot\r\n", "MicroPython v1.24.0 on 2024-10-25\r\n", ">>> "];

/** A REPL: echoes `getPAR()`, then prints the value, then a prompt. */
function repl(parValue: string, reboot: string[] = REBOOT_BANNER): MockTransport {
  const transport = createMockTransport();
  vi.mocked(transport.send).mockImplementation((sent: string) => {
    if (sent === "\x01") {
      setTimeout(() => transport.simulateData(RAW_BANNER), 0);
    } else if (sent === "\x02\x04") {
      reboot.forEach((burst, index) => {
        setTimeout(() => transport.simulateData(burst), 20 * (index + 1));
      });
    } else if (sent === "getPAR()\r") {
      setTimeout(() => transport.simulateData(`getPAR()\r\n${parValue}\r\n>>> `), 0);
    }
    return Promise.resolve();
  });
  return transport;
}

async function connected(transport: MockTransport): Promise<MicroPythonParReference> {
  const instrument = new MicroPythonParReference({ identifyTimeoutMs: 200, readTimeoutMs: 200 });
  await instrument.initialize(transport);
  return instrument;
}

describe("MicroPythonParReference", () => {
  it("identifies by the raw-REPL banner", async () => {
    const instrument = await connected(repl("0.69"));

    const reply = await instrument.identify();

    expect(reply).toContain("raw REPL");
  });

  // The raw prompt is the same on every board, so without the reboot's banner a run could
  // not say which firmware its reference ran.
  it("names the firmware its reboot banner reports", async () => {
    const instrument = await connected(repl("0.69"));

    const reply = await instrument.identify();

    expect(reply).toBe("raw REPL; CTRL-B to exit | MicroPython v1.24.0 on 2024-10-25");
  });

  it("keeps a firmware banner that arrives in two pieces", async () => {
    const instrument = await connected(
      repl("0.69", ["MPY: soft reboot\r\nMicroPython v1.2", "4.0 on 2024-10-25; Pico\r\n>>> "]),
    );

    const reply = await instrument.identify();

    expect(reply).toBe("raw REPL; CTRL-B to exit | MicroPython v1.24.0 on 2024-10-25; Pico");
  });

  it("answers with the raw-REPL banner alone when no firmware banner arrives", async () => {
    const instrument = await connected(repl("0.69", []));

    const reply = await instrument.identify();

    expect(reply).toBe("raw REPL; CTRL-B to exit");
  });

  // The board's own script defines getPAR(); interrupting it to identify
  // means it has to be rebooted before the first read will answer.
  it("leaves raw mode and soft-reboots after identifying", async () => {
    const transport = repl("0.69");
    const instrument = await connected(transport);

    await instrument.identify();

    expect(vi.mocked(transport.send).mock.calls.map(([payload]) => payload)).toEqual([
      "\x01",
      "\x02\x04",
    ]);
  });

  it("reads PAR from the line after the REPL echo", async () => {
    const instrument = await connected(repl("0.6893559"));

    await expect(instrument.read("par")).resolves.toBeCloseTo(0.6893559, 6);
  });

  // The reboot prints its banner over the next few hundred milliseconds. Read straight
  // after identifying, the first value line used to be "MicroPython v1.24.0".
  it("refuses a value the line lost a digit of, and gives the next read its own", async () => {
    const transport = repl("412.5");
    const instrument = await connected(transport);
    vi.mocked(transport.send).mockImplementationOnce(() => {
      setTimeout(() => {
        transport.simulateData("getPAR()\r\n41");
        transport.simulateDataLoss();
        transport.simulateData(".5\r\n>>> ");
      }, 0);
      return Promise.resolve();
    });

    await expect(instrument.read("par")).rejects.toThrow(
      "The serial line lost data during the reply",
    );
    await expect(instrument.read("par")).resolves.toBe(412.5);
  });

  it("waits out the reboot banner so the first read is not taken from it", async () => {
    const instrument = await connected(repl("176.4"));

    await instrument.identify();

    await expect(instrument.read("par")).resolves.toBeCloseTo(176.4, 6);
  });

  it("declares its one reading for procedure authors", () => {
    const instrument = new MicroPythonParReference();

    expect(instrument.readings.map((reading) => reading.name)).toEqual(["par"]);
    expect(instrument.setpoints).toEqual([]);
  });

  describe("guards", () => {
    it("refuses a reading it does not have", async () => {
      const instrument = await connected(repl("1"));

      await expect(instrument.read("temperature")).rejects.toThrow(/no reading "temperature"/);
    });

    it("refuses to apply any setpoint", async () => {
      const instrument = await connected(repl("1"));

      await expect(instrument.applySetpoint("current_a", 1)).rejects.toThrow(/no setpoint/);
    });

    it("rejects a non-numeric answer rather than recording NaN", async () => {
      const instrument = await connected(repl("Traceback (most recent call last):"));

      await expect(instrument.read("par")).rejects.toThrow(/not a number/);
    });

    it("refuses to read before a transport is attached", async () => {
      const instrument = new MicroPythonParReference();

      await expect(instrument.read("par")).rejects.toThrow(/not initialized/);
    });

    it("accepts a reply that was already buffered before the wait began", async () => {
      const transport = createMockTransport();
      vi.mocked(transport.send).mockImplementation((sent: string) => {
        if (sent === "getPAR()\r") transport.simulateData("getPAR()\r\n0.69\r\n>>> ");
        return Promise.resolve();
      });
      const instrument = await connected(transport);

      await expect(instrument.read("par")).resolves.toBe(0.69);
    });

    it("assembles a reply that arrives in pieces", async () => {
      const transport = createMockTransport();
      vi.mocked(transport.send).mockImplementation((sent: string) => {
        if (sent === "getPAR()\r") {
          setTimeout(() => transport.simulateData("getPAR()\r\n0."), 0);
          setTimeout(() => transport.simulateData("69\r\n>>> "), 5);
        }
        return Promise.resolve();
      });
      const instrument = await connected(transport);

      await expect(instrument.read("par")).resolves.toBe(0.69);
    });

    it("rejects when the board stays silent", async () => {
      const instrument = await connected(createMockTransport());

      await expect(instrument.read("par")).rejects.toThrow(/did not answer/);
    });

    it("discards an oversized receive buffer", async () => {
      const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const transport = createMockTransport();
      const instrument = new MicroPythonParReference({ readTimeoutMs: 50 }, logger);
      await instrument.initialize(transport);

      transport.simulateData("x".repeat(DEFAULT_MAX_BUFFER_SIZE + 1));

      expect(logger.error).toHaveBeenCalledWith(
        "MicroPython receive buffer exceeded max size, discarding data",
      );
    });
  });
});
