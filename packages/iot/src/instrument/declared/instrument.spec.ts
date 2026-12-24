import { describe, expect, it, vi } from "vitest";

import { DEFAULT_MAX_BUFFER_SIZE } from "../../driver/driver-base.ts";
import type { MockTransport } from "../../driver/testing/mock-transport.ts";
import { createMockTransport } from "../../driver/testing/mock-transport.ts";
import { identityMatches } from "../interface.ts";
import type { BenchInstrumentDeclaration, DeclaredLineEnding } from "./declaration.ts";
import { DeclaredBenchInstrument } from "./instrument.ts";

const LAMP_SUPPLY: BenchInstrumentDeclaration = {
  declarationId: "6f2b3c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b",
  name: "Rigol lamp supply",
  identityCommand: "*IDN?",
  identityText: "RIGOL",
  baudRate: 9600,
  lineEnding: "crlf",
  setpoints: [
    { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 6.6, decimals: 3 },
  ],
  readings: [{ name: "current_out", unit: "A", command: "MEAS:CURR?", pattern: "^CURR:(.*)$" }],
  safeCommand: "OUTP OFF",
};

const IDN_REPLY = "RIGOL TECHNOLOGIES,DP711,DP7A0000001,00.01.05\r\n";

/** Answers specific payloads; anything else stays silent. */
function replying(replies: Partial<Record<string, string>>): MockTransport {
  const transport = createMockTransport();
  vi.mocked(transport.send).mockImplementation((sent: string) => {
    const reply = replies[sent];
    if (reply !== undefined) {
      setTimeout(() => transport.simulateData(reply), 0);
    }
    return Promise.resolve();
  });
  return transport;
}

async function connected(
  transport: MockTransport,
  declaration: BenchInstrumentDeclaration = LAMP_SUPPLY,
): Promise<DeclaredBenchInstrument> {
  const instrument = new DeclaredBenchInstrument(declaration, {
    identifyTimeoutMs: 200,
    readTimeoutMs: 200,
  });
  await instrument.initialize(transport);
  return instrument;
}

describe("DeclaredBenchInstrument", () => {
  it("names itself after the declaration and matches its identity text", () => {
    const instrument = new DeclaredBenchInstrument(LAMP_SUPPLY);

    expect(instrument.model).toBe("declared:6f2b3c1e-4a5d-4e6f-8a7b-9c0d1e2f3a4b");
    expect(instrument.identityToken).toBe("RIGOL");
    expect(identityMatches(instrument, IDN_REPLY)).toBe(true);
  });

  describe("identify", () => {
    it("sends the identity command on a line of its own, ended as declared", async () => {
      const transport = replying({ "\r\n*IDN?\r\n": IDN_REPLY });
      const instrument = await connected(transport);

      await expect(instrument.identify()).resolves.toBe(
        "RIGOL TECHNOLOGIES,DP711,DP7A0000001,00.01.05",
      );
      expect(transport.send).toHaveBeenCalledExactlyOnceWith("\r\n*IDN?\r\n");
    });

    it.each<[DeclaredLineEnding, string]>([
      ["lf", "\n"],
      ["cr", "\r"],
    ])("ends every command with %s when declared", async (lineEnding, ending) => {
      const identityPayload = `${ending}*IDN?${ending}`;
      const transport = replying({ [identityPayload]: IDN_REPLY });
      const instrument = await connected(transport, { ...LAMP_SUPPLY, lineEnding });

      await instrument.identify();
      await instrument.shutdown();

      expect(vi.mocked(transport.send).mock.calls.map(([payload]) => payload)).toEqual([
        identityPayload,
        `OUTP OFF${ending}`,
      ]);
    });

    it("does not take a line break ahead of the reply for the reply", async () => {
      const transport = replying({ "\r\n*IDN?\r\n": `\r\n${IDN_REPLY}` });
      const instrument = await connected(transport);

      await expect(instrument.identify()).resolves.toContain("RIGOL");
    });

    it("accepts a reply ended by a carriage return alone", async () => {
      const transport = replying({ "\r\n*IDN?\r\n": "RIGOL DP711\r" });
      const instrument = await connected(transport);

      await expect(instrument.identify()).resolves.toBe("RIGOL DP711");
    });

    it("assembles a reply that arrives in pieces", async () => {
      const transport = createMockTransport();
      vi.mocked(transport.send).mockImplementation(() => {
        setTimeout(() => transport.simulateData("RIGOL TECHNOLOGIES,"), 0);
        setTimeout(() => transport.simulateData("DP711\r\n"), 5);
        return Promise.resolve();
      });
      const instrument = await connected(transport);

      await expect(instrument.identify()).resolves.toBe("RIGOL TECHNOLOGIES,DP711");
    });

    // A REPL or a sketch that echoes its input answers with the command first.
    it("skips an echo of the identity command and takes the line after it", async () => {
      const transport = replying({ "\r\n*IDN?\r\n": `*IDN?\r\n${IDN_REPLY}` });
      const instrument = await connected(transport);

      await expect(instrument.identify()).resolves.toBe(
        "RIGOL TECHNOLOGIES,DP711,DP7A0000001,00.01.05",
      );
    });

    it("takes the line that carries the identity text when the instrument acknowledges first", async () => {
      const transport = replying({ "\r\n*IDN?\r\n": `OK\r\n${IDN_REPLY}` });
      const instrument = await connected(transport);

      await expect(instrument.identityReply()).resolves.toEqual([
        "OK",
        "RIGOL TECHNOLOGIES,DP711,DP7A0000001,00.01.05",
      ]);
      await expect(instrument.identify()).resolves.toBe(
        "RIGOL TECHNOLOGIES,DP711,DP7A0000001,00.01.05",
      );
    });

    it("rejects an echo with nothing after it within the timeout", async () => {
      const transport = replying({ "\r\n*IDN?\r\n": "*IDN?\r\n" });
      const instrument = await connected(transport);

      await expect(instrument.identify()).rejects.toThrow("Rigol lamp supply did not answer");
    });

    it("rejects when nothing answers the identity command", async () => {
      const instrument = await connected(createMockTransport());

      await expect(instrument.identify()).rejects.toThrow("Rigol lamp supply did not answer");
    });
  });

  describe("applySetpoint", () => {
    it("fills the template with the value at the declared decimals", async () => {
      const transport = createMockTransport();
      const instrument = await connected(transport);

      await instrument.applySetpoint("current_a", 0.1 + 0.2);

      expect(transport.send).toHaveBeenCalledWith("CURR 0.300\r\n");
    });

    it("sends whole numbers when the declaration asks for no decimals", async () => {
      const transport = createMockTransport();
      const instrument = await connected(transport, {
        ...LAMP_SUPPLY,
        setpoints: [{ ...LAMP_SUPPLY.setpoints[0], decimals: 0 }],
      });

      await instrument.applySetpoint("current_a", 2.4);

      expect(transport.send).toHaveBeenCalledWith("CURR 2\r\n");
    });

    // Refused before anything is sent: a wrong value must never reach the lamp.
    it.each([
      ["above the maximum", 6.7],
      ["below the minimum", -0.1],
      ["not a number", Number.NaN],
      ["infinite", Number.POSITIVE_INFINITY],
    ])("refuses a value %s, naming the limit and unit", async (_label, value) => {
      const transport = createMockTransport();
      const instrument = await connected(transport);

      await expect(instrument.applySetpoint("current_a", value)).rejects.toThrow(
        "Setpoint current_a must be between 0 and 6.6 A",
      );
      expect(transport.send).not.toHaveBeenCalled();
    });

    // Inside the limits as asked, outside them once rounded to the declared decimals.
    it.each([
      [6.65, 1],
      [6.6, 0],
      [0.5, 0],
    ])(
      "refuses the maximum %s asked at %s decimals, which rounds past it, before anything is sent",
      async (max, decimals) => {
        const transport = createMockTransport();
        const instrument = await connected(transport, {
          ...LAMP_SUPPLY,
          setpoints: [{ ...LAMP_SUPPLY.setpoints[0], max, decimals }],
        });

        await expect(instrument.applySetpoint("current_a", max)).rejects.toThrow(
          `Setpoint current_a must be between 0 and ${max} A`,
        );
        expect(transport.send).not.toHaveBeenCalled();
      },
    );

    it("refuses a setpoint it was not declared with, before anything is sent", async () => {
      const transport = createMockTransport();
      const instrument = await connected(transport);

      await expect(instrument.applySetpoint("voltage_v", 1)).rejects.toThrow(
        'Rigol lamp supply has no setpoint "voltage_v"',
      );
      expect(transport.send).not.toHaveBeenCalled();
    });

    it("refuses to act before a transport is attached", async () => {
      const instrument = new DeclaredBenchInstrument(LAMP_SUPPLY);

      await expect(instrument.applySetpoint("current_a", 1)).rejects.toThrow(
        /transport not initialized/,
      );
    });
  });

  describe("read", () => {
    it("returns the number the pattern captures from the reply", async () => {
      const transport = replying({ "MEAS:CURR?\r\n": "CURR:2.398\r\n" });
      const instrument = await connected(transport);

      await expect(instrument.read("current_out")).resolves.toBe(2.398);
      expect(transport.send).toHaveBeenCalledWith("MEAS:CURR?\r\n");
    });

    it("skips an echo of the reading's command and reads the line after it", async () => {
      const transport = replying({ "MEAS:CURR?\r\n": "MEAS:CURR?\r\nCURR:2.398\r\n" });
      const instrument = await connected(transport);

      await expect(instrument.read("current_out")).resolves.toBe(2.398);
    });

    it("refuses a value the line lost a digit of, and gives the next read its own", async () => {
      const transport = replying({ "MEAS:CURR?\r\n": "CURR:2.405\r\n" });
      const instrument = await connected(transport);
      vi.mocked(transport.send).mockImplementationOnce(() => {
        setTimeout(() => {
          transport.simulateData("CURR:2.");
          transport.simulateDataLoss();
          transport.simulateData("05\r\n");
        }, 0);
        return Promise.resolve();
      });

      await expect(instrument.read("current_out")).rejects.toThrow(
        "The serial line lost data during the reply",
      );
      await expect(instrument.read("current_out")).resolves.toBe(2.405);
    });

    it("waits out the answer behind an echo the line lost part of", async () => {
      const transport = replying({ "MEAS:CURR?\r\n": "CURR:2.405\r\n" });
      const instrument = await connected(transport);
      let hasAnswered = false;
      vi.mocked(transport.send).mockImplementationOnce(() => {
        setTimeout(() => {
          transport.simulateData("MEAS:");
          transport.simulateDataLoss();
          transport.simulateData("URR?\r\n");
        }, 0);
        setTimeout(() => {
          hasAnswered = true;
          transport.simulateData("CURR:1.100\r\n");
        }, 30);
        return Promise.resolve();
      });

      await expect(instrument.read("current_out")).rejects.toThrow(
        "The serial line lost data during the reply",
      );
      expect(hasAnswered).toBe(true);
      await expect(instrument.read("current_out")).resolves.toBe(2.405);
    });

    it("quotes a reply the pattern does not match", async () => {
      const transport = replying({ "MEAS:CURR?\r\n": "ERR -113\r\n" });
      const instrument = await connected(transport);

      await expect(instrument.read("current_out")).rejects.toThrow(
        'Rigol lamp supply answered "ERR -113" to current_out, which its pattern does not match',
      );
    });

    it.each([
      ["text", "CURR:high"],
      ["empty", "CURR:"],
    ])("quotes a reply whose capture is %s rather than a number", async (_label, reply) => {
      const transport = replying({ "MEAS:CURR?\r\n": `${reply}\r\n` });
      const instrument = await connected(transport);

      await expect(instrument.read("current_out")).rejects.toThrow(
        `Rigol lamp supply answered "${reply}" to current_out, not a number`,
      );
    });

    it("quotes a reply whose optional capture took no part in the match", async () => {
      const transport = replying({ "MEAS:CURR?\r\n": "CURR\r\n" });
      const instrument = await connected(transport, {
        ...LAMP_SUPPLY,
        readings: [{ ...LAMP_SUPPLY.readings[0], pattern: "^CURR(?::([0-9.]+))?$" }],
      });

      await expect(instrument.read("current_out")).rejects.toThrow(
        'Rigol lamp supply answered "CURR" to current_out, not a number',
      );
    });

    // The pattern would match this line and read a number; the length refuses it first.
    it("refuses a reply line over 256 characters without applying the pattern", async () => {
      const transport = replying({ "MEAS:CURR?\r\n": `CURR:${"1".repeat(252)}\r\n` });
      const instrument = await connected(transport);

      await expect(instrument.read("current_out")).rejects.toThrow(
        "Rigol lamp supply answered current_out with 257 characters, more than the 256 a reading may be",
      );
    });

    it("reads a reply line of exactly 256 characters", async () => {
      const transport = replying({ "MEAS:CURR?\r\n": `CURR:${"1".repeat(251)}\r\n` });
      const instrument = await connected(transport);

      await expect(instrument.read("current_out")).resolves.toBe(Number("1".repeat(251)));
    });

    it("refuses a reading it was not declared with", async () => {
      const instrument = await connected(createMockTransport());

      await expect(instrument.read("voltage_out")).rejects.toThrow(
        'Rigol lamp supply has no reading "voltage_out"',
      );
    });

    it("waits as long as the caller allows for a slow reading", async () => {
      const transport = createMockTransport();
      vi.mocked(transport.send).mockImplementation(() => {
        setTimeout(() => transport.simulateData("CURR:1.000\r\n"), 300);
        return Promise.resolve();
      });
      const instrument = await connected(transport);

      await expect(instrument.read("current_out", 1_000)).resolves.toBe(1);
    });
  });

  describe("shutdown", () => {
    it("sends the declared safe command", async () => {
      const transport = createMockTransport();
      const instrument = await connected(transport);

      await instrument.shutdown();

      expect(transport.send).toHaveBeenCalledWith("OUTP OFF\r\n");
    });

    it("is a no-op when no transport was ever attached", async () => {
      await expect(new DeclaredBenchInstrument(LAMP_SUPPLY).shutdown()).resolves.toBeUndefined();
    });

    it("shuts down and forgets the transport on destroy, even when the safe write fails", async () => {
      const transport = createMockTransport();
      const instrument = await connected(transport);
      vi.mocked(transport.send).mockRejectedValue(new Error("port closed"));

      await expect(instrument.destroy()).resolves.toBeUndefined();
      expect(transport.send).toHaveBeenCalledWith("OUTP OFF\r\n");
      await expect(instrument.applySetpoint("current_a", 1)).rejects.toThrow(
        /transport not initialized/,
      );
    });

    // The same cap as the built-in instruments: a port streaming indefinitely must not
    // grow the buffer without bound.
    it("discards an oversized receive buffer instead of growing it", async () => {
      const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
      const transport = createMockTransport();
      const instrument = new DeclaredBenchInstrument(
        LAMP_SUPPLY,
        { identifyTimeoutMs: 50 },
        logger,
      );
      await instrument.initialize(transport);

      transport.simulateData("x".repeat(DEFAULT_MAX_BUFFER_SIZE + 1));

      expect(logger.error).toHaveBeenCalledWith(
        "Rigol lamp supply receive buffer exceeded max size, discarding data",
      );
    });
  });
});
