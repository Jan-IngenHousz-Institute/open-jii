import { describe, expect, it, vi } from "vitest";

import type { MockTransport } from "../driver/testing/mock-transport.ts";
import { createMockTransport } from "../driver/testing/mock-transport.ts";
import type { IReopenableTransportAdapter, SerialPortSettings } from "../transport/interface.ts";
import { DECLARED_MODEL_PREFIX } from "./declared/declaration.ts";
import type { BenchInstrumentDeclaration } from "./declared/declaration.ts";
import { handshakeMatches } from "./interface.ts";
import { KIPRIM_COMMANDS } from "./kiprim/commands.ts";
import {
  BENCH_INSTRUMENTS,
  BENCH_PROBE_TIMEOUT_MS,
  askPort,
  benchInstrumentForHandshake,
  declarationsForHandshake,
  identifyBenchInstrument,
  identifyDeclaredInstrument,
  suggestedIdentityText,
} from "./registry.ts";
import type {
  BenchIdentification,
  BenchUnrecognised,
  DeclaredIdentification,
  DeclaredUnrecognised,
} from "./registry.ts";

function identified(result: BenchIdentification | BenchUnrecognised): BenchIdentification {
  if (result.kind !== "identified") {
    throw new Error(`Nothing was identified; the port answered ${result.replies.join(", ")}`);
  }
  return result;
}

function unrecognised(result: BenchIdentification | BenchUnrecognised): BenchUnrecognised {
  if (result.kind !== "unrecognised") {
    throw new Error(`Expected nothing to be recognised, but ${result.instrument.model} was`);
  }
  return result;
}

function respondingWith(reply: string): MockTransport {
  const transport = createMockTransport();
  vi.mocked(transport.send).mockImplementation(() => {
    setTimeout(() => transport.simulateData(reply), 0);
    return Promise.resolve();
  });
  return transport;
}

describe("bench instrument registry", () => {
  it("identifies a supply from whatever it answers on the port", async () => {
    const transport = respondingWith("KIPRIM,DC310S,25011669,FV:V5.2.0\n");

    const identification = await identifyBenchInstrument(transport);

    expect(identified(identification).instrument.model).toBe("kiprim-dc");
  });

  // Discovery is by identity reply, not by port order or configuration, so a
  // vendor's formatting around the token does not have to be anticipated.
  it("matches the token inside a longer vendor string, case-insensitively", async () => {
    const transport = respondingWith("  kiprim technologies,dc source,0001,v2\r\n");

    const identification = await identifyBenchInstrument(transport);

    expect(identified(identification).instrument.model).toBe("kiprim-dc");
  });

  // The reference answers Ctrl-A, not *IDN?, so the probe order has to reach it.
  it("identifies a MicroPython reference by its raw-REPL banner", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.send).mockImplementation((sent: string) => {
      if (sent === "\x01") {
        setTimeout(() => transport.simulateData("raw REPL; CTRL-B to exit\r\n>"), 0);
      }
      return Promise.resolve();
    });

    const identification = await identifyBenchInstrument(transport);

    expect(identified(identification).instrument.model).toBe("micropython-par-reference");
  });

  // Two roles can be served by one instrument class and told apart only by the name
  // the unit reports, so the class alone does not answer "is this the declared role".
  it("surfaces the identity reply beside the instrument, so a caller can match a declared role", async () => {
    const transport = respondingWith("KIPRIM,DC310S,25011669,FV:V5.2.0\n");

    const identification = await identifyBenchInstrument(transport);

    expect(identified(identification).reply).toBe("KIPRIM,DC310S,25011669,FV:V5.2.0");
  });

  it("does not drive a port whose instrument it did not recognise", async () => {
    const transport = respondingWith("raw REPL; CTRL-B to exit\r\n>");

    const identification = await identifyBenchInstrument(transport);

    expect(identified(identification).instrument.model).toBe("micropython-par-reference");
    expect(transport.send).not.toHaveBeenCalledWith(KIPRIM_COMMANDS.setCurrent(0));
  });

  // One probe is carriage-return framed and the reference console is newline framed, so
  // without a terminator between candidates the reference reads the two fused together
  // and never names itself.
  it("identifies a newline-framed reference after a probe that ends its line differently", async () => {
    const transport = createMockTransport();
    let pending = "";
    vi.mocked(transport.send).mockImplementation((sent: string) => {
      pending += sent;

      let newline;
      while ((newline = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, newline).trim();
        pending = pending.slice(newline + 1);
        const answer =
          line === "hello"
            ? "MiniPAR,1.1,1.03\n"
            : line === "get_name"
              ? "Par_REF\n"
              : "error:unknown_command\n";
        setTimeout(() => transport.simulateData(answer), 0);
      }
      return Promise.resolve();
    });

    const identification = await identifyBenchInstrument(transport);

    expect(identified(identification).instrument.model).toBe("minipar-reference");
    expect(identified(identification).reply).toContain("Par_REF");
  });

  it("carries the serial a MiniPAR reference reports beside its identity reply", async () => {
    const transport = createMockTransport();
    const answers: Partial<Record<string, string>> = {
      "hello\n": "MiniPAR,1.1,1.05\r\n",
      "get_name\n": "Par_REF\r\n",
      '[{"label":"hello"}]\n':
        '{"device_name":"MiniPAR","device_version":"1.1","device_id":"A4:CF:12:6B:3E:02","device_battery":"NaN","device_firmware":1.05,"sample":[{"protocol_id":"NaN","set":[{"device":"MiniPAR","version":"1.1"}]}]}7A1E3AA1\n',
    };
    vi.mocked(transport.send).mockImplementation((sent: string) => {
      const answer = answers[sent] ?? "error:unknown_command\r\n";
      setTimeout(() => transport.simulateData(answer), 0);
      return Promise.resolve();
    });

    const identification = identified(await identifyBenchInstrument(transport));

    expect(identification.instrument.model).toBe("minipar-reference");
    expect(identification.reply).toBe("MiniPAR,1.1,1.05 | Par_REF");
    expect(identification.serial).toBe("A4:CF:12:6B:3E:02");
  });

  describe("an identified reference", () => {
    async function identifiedReference() {
      const transport = createMockTransport();
      const answers: Partial<Record<string, string>> = {
        "hello\n": "MiniPAR,1.1,1.05\r\n",
        "get_name\n": "Par_REF\r\n",
        "par\n": "412.50\r\n",
      };
      vi.mocked(transport.send).mockImplementation((sent: string) => {
        const answer = answers[sent] ?? "error:unknown_command\r\n";
        setTimeout(() => transport.simulateData(answer), 0);
        return Promise.resolve();
      });
      const { instrument } = identified(await identifyBenchInstrument(transport));
      return { transport, instrument };
    }

    it("is told that the line lost part of its reading", async () => {
      const { transport, instrument } = await identifiedReference();
      vi.mocked(transport.send).mockImplementationOnce(() => {
        setTimeout(() => {
          transport.simulateData("41");
          transport.simulateDataLoss();
          transport.simulateData(".50\r\n");
        }, 0);
        return Promise.resolve();
      });

      await expect(instrument.read?.("par")).rejects.toThrow(
        "The serial line lost data during the reply",
      );
      await expect(instrument.read?.("par")).resolves.toBe(412.5);
    });

    it("stops waiting for a reading when its cable is pulled", async () => {
      const { transport, instrument } = await identifiedReference();
      vi.mocked(transport.send).mockImplementationOnce(() => {
        setTimeout(() => transport.simulateLoss(new Error("The device has been lost.")), 0);
        return Promise.resolve();
      });

      await expect(instrument.read?.("par")).rejects.toThrow("The device has been lost.");
    });
  });

  it("carries no serial for an instrument that reports none", async () => {
    const transport = respondingWith("KIPRIM,DC310S,25011669,FV:V5.2.0\n");

    const identification = await identifyBenchInstrument(transport);

    expect(identified(identification).serial).toBeUndefined();
  });

  // An operator facing "nothing recognised" needs to see what is on the port, or a
  // third-party unit that answers differently than expected cannot be diagnosed.
  it("keeps what an instrument nothing recognises answered", async () => {
    const transport = respondingWith("KEITHLEY INSTRUMENTS,MODEL 2450,04123456,1.7.12b\n");

    const result = unrecognised(await identifyBenchInstrument(transport));

    expect(result.replies).toContain("KEITHLEY INSTRUMENTS,MODEL 2450,04123456,1.7.12b");
  });

  // A supply that echoes the query answers with the echo first, and the candidate reads
  // only that line; the identity that tells what is plugged in comes after it.
  it("keeps every line the port sent when a candidate read only the first", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.send).mockImplementation((sent: string) => {
      if (sent === KIPRIM_COMMANDS.IDENTIFY) {
        setTimeout(() => transport.simulateData("*IDN?\nACME,PSU-3005,0042,1.2\n"), 0);
      }
      return Promise.resolve();
    });

    const result = unrecognised(await identifyBenchInstrument(transport));

    expect(result.replies).toEqual(["*IDN?", "ACME,PSU-3005,0042,1.2"]);
  });

  // A candidate that names itself in two commands fails as a whole when the second goes
  // unanswered, but the port did answer the first.
  it("keeps what the port answered before a probe's later command went unanswered", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.send).mockImplementation((sent: string) => {
      if (sent === "hello\n") {
        setTimeout(() => transport.simulateData("MiniPAR,1.1,1.03\n"), 0);
      }
      return Promise.resolve();
    });

    const result = unrecognised(await identifyBenchInstrument(transport));

    expect(result.replies).toEqual(["MiniPAR,1.1,1.03"]);
  });

  // Every candidate asks the same port in turn, so the operator waiting on Connect pays
  // the sum of them. Each gets the probe budget, not its own working timeout.
  it("reports a silent port rather than hanging, within the probe budget", async () => {
    const startedAt = performance.now();

    expect(await identifyBenchInstrument(createMockTransport())).toEqual({
      kind: "unrecognised",
      replies: [],
    });

    const spent = performance.now() - startedAt;
    expect(spent).toBeLessThan(BENCH_INSTRUMENTS.length * BENCH_PROBE_TIMEOUT_MS * 1.5);
  });

  // A declared instrument's commands reach only the port connected for its role; probing
  // every port with them would send one instrument's commands to another.
  it("never probes with a declared instrument", () => {
    const models = BENCH_INSTRUMENTS.map((create) => create().model);

    expect(models.filter((model) => model.startsWith(DECLARED_MODEL_PREFIX))).toEqual([]);
  });

  describe("procedure authoring", () => {
    // Lets a definition editor tell an author that a declared handshake names
    // nothing the platform can drive, before anyone carries a rig to a bench.
    it("resolves a declared handshake without touching hardware", () => {
      expect(benchInstrumentForHandshake("KIPRIM")?.model).toBe("kiprim-dc");
      expect(benchInstrumentForHandshake("raw REPL")?.model).toBe("micropython-par-reference");
      expect(benchInstrumentForHandshake("Par_REF")).toBeNull();
    });

    it("declares the readings a procedure may take from a reference", () => {
      const reference = benchInstrumentForHandshake("raw REPL");

      expect(reference?.readings?.map((reading) => reading.name)).toEqual(["par"]);
    });

    it("declares the setpoints a procedure may drive, with their limits", () => {
      const instrument = benchInstrumentForHandshake("KIPRIM");

      expect(instrument?.setpoints.map((setpoint) => setpoint.name)).toEqual([
        "current_a",
        "voltage_v",
      ]);
      expect(instrument?.setpoints[0]).toMatchObject({ unit: "A", min: 0 });
    });
  });

  describe("declared instruments", () => {
    const LAMP: BenchInstrumentDeclaration = {
      declarationId: "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5201",
      name: "Rigol lamp supply",
      identityCommand: "*IDN?",
      identityText: "RIGOL TECHNOLOGIES,DP832",
      baudRate: 9600,
      lineEnding: "crlf",
      setpoints: [
        { name: "current_a", unit: "A", command: "CURR {value}", min: 0, max: 6.6, decimals: 3 },
      ],
      readings: [],
      safeCommand: "OUTP OFF",
    };
    const REFERENCE: BenchInstrumentDeclaration = {
      ...LAMP,
      declarationId: "6f1f0a52-6f0e-4d0a-9d55-0d6f1f0a5202",
      name: "Lab PAR reference",
      identityCommand: "id",
      identityText: "PARREF",
      baudRate: 57600,
      lineEnding: "lf",
      safeCommand: "idle",
    };

    interface Opening {
      settings: SerialPortSettings;
      sent: string[];
    }

    /**
     * One physical port: every reopen is recorded with what was written while it was open. With a
     * line gap, each line of a reply arrives that long after the one before it.
     */
    function reopenablePort(
      answer: (payload: string, settings: SerialPortSettings) => string,
      lineGapMs = 0,
    ) {
      const openings: Opening[] = [];
      const isLineByLine = lineGapMs > 0;

      function open(settings: SerialPortSettings): IReopenableTransportAdapter {
        const opening: Opening = { settings, sent: [] };
        openings.push(opening);
        let receive: ((data: string) => void) | undefined;

        return {
          isConnected: () => true,
          send: (data) => {
            opening.sent.push(data);
            const reply = answer(data, settings);
            const chunks = isLineByLine ? reply.split(/(?<=\n)/) : [reply];
            chunks.forEach((chunk, index) => {
              setTimeout(() => receive?.(chunk), index * lineGapMs);
            });
            return Promise.resolve();
          },
          onDataReceived: (callback) => {
            receive = callback;
          },
          onStatusChanged: () => undefined,
          disconnect: () => Promise.resolve(),
          reopen: (next) => Promise.resolve(open(next)),
        };
      }

      return { transport: open({ baudRate: 115200 }), openings };
    }

    function identifiedDeclared(
      result: DeclaredIdentification<BenchInstrumentDeclaration> | DeclaredUnrecognised,
    ): DeclaredIdentification<BenchInstrumentDeclaration> {
      if (result.kind !== "identified") {
        throw new Error("No declared instrument was identified");
      }
      return result;
    }

    it("chooses the declarations whose identity text carries a role's handshake, without hardware", () => {
      expect(declarationsForHandshake([LAMP, REFERENCE], "dp832")).toEqual([LAMP]);
      expect(declarationsForHandshake([LAMP, REFERENCE], "ParRef")).toEqual([REFERENCE]);
      expect(declarationsForHandshake([LAMP, REFERENCE], "RIGOL DP832 unit 2")).toEqual([]);
    });

    it("connects each of two instruments of one model to its own declaration, whichever was declared last", async () => {
      const first = { ...LAMP, identityText: "RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14" };
      const model = {
        ...LAMP,
        declarationId: "5b0f6c2e-0d5c-4f3e-9a51-3f3a2b1c0d02",
        identityText: "RIGOL TECHNOLOGIES,DP832,",
      };
      const connectedAs = async (reply: string, declared: (typeof LAMP)[]) => {
        const port = reopenablePort((payload) =>
          payload === "\r\n*IDN?\r\n" ? `${reply}\r\n` : "\r\n",
        );
        const identification = identifiedDeclared(
          await identifyDeclaredInstrument(
            port.transport,
            declarationsForHandshake(declared, "DP832"),
          ),
        );
        return identification.declaration.declarationId;
      };

      for (const declared of [
        [model, first],
        [first, model],
      ]) {
        expect(await connectedAs("RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14", declared)).toBe(
          first.declarationId,
        );
        expect(await connectedAs("RIGOL TECHNOLOGIES,DP832,DP8B777,00.01.16", declared)).toBe(
          model.declarationId,
        );
      }
    });

    it("reopens the port at the declaration's baud rate and line ending and identifies it", async () => {
      const port = reopenablePort((payload, settings) =>
        payload === "\r\n*IDN?\r\n" && settings.baudRate === 9600
          ? "RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14\r\n"
          : "\r\n",
      );

      const identification = identifiedDeclared(
        await identifyDeclaredInstrument(port.transport, [LAMP]),
      );

      expect(identification.instrument.model).toBe(`${DECLARED_MODEL_PREFIX}${LAMP.declarationId}`);
      expect(identification.reply).toBe("RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14");
      expect(port.openings[port.openings.length - 1]).toEqual({
        settings: { baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none" },
        sent: ["\r\n*IDN?\r\n"],
      });
    });

    it("identifies an instrument on the second line of its reply and records that line", async () => {
      const port = reopenablePort((payload) =>
        payload === "\r\n*IDN?\r\n"
          ? "OK\r\nRIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14\r\n"
          : "ERR\r\n",
      );

      const identification = identifiedDeclared(
        await identifyDeclaredInstrument(port.transport, [LAMP]),
      );

      expect(identification.reply).toBe("RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14");
    });

    it("passes over a candidate whose reply lacks its identity text, never sending its safe command", async () => {
      const port = reopenablePort((payload) => (payload === "\nid\n" ? "PARREF v1\n" : "ERR\r\n"));

      const identification = identifiedDeclared(
        await identifyDeclaredInstrument(port.transport, [LAMP, REFERENCE]),
      );

      expect(identification.instrument.model).toBe(
        `${DECLARED_MODEL_PREFIX}${REFERENCE.declarationId}`,
      );
      expect(identification.declaration).toBe(REFERENCE);
      expect(port.openings.map(({ settings, sent }) => [settings.baudRate, sent])).toEqual([
        [115200, []],
        [9600, ["\r\n*IDN?\r\n"]],
        [57600, ["\nid\n"]],
      ]);
    });

    it("hands back the last port it opened, with what it answered, when no candidate answers", async () => {
      const port = reopenablePort(() => "ERR\r\n");

      const result = await identifyDeclaredInstrument(port.transport, [LAMP]);

      expect(result).toMatchObject({ kind: "unrecognised", replies: ["ERR"] });
      expect(port.openings).toHaveLength(2);
    });

    it("keeps each distinct line the port answered, over all the candidates", async () => {
      const port = reopenablePort((_payload, settings) =>
        settings.baudRate === LAMP.baudRate ? "KEYSIGHT TECHNOLOGIES,E36312A\r\n" : "ERR\n",
      );

      const result = await identifyDeclaredInstrument(port.transport, [LAMP, LAMP, REFERENCE]);

      expect(result).toMatchObject({
        kind: "unrecognised",
        replies: ["KEYSIGHT TECHNOLOGIES,E36312A", "ERR"],
      });
    });

    it("asks a port one command and keeps every line it answers, without the echo", async () => {
      const transport = respondingWith("*IDN?\r\nRIGOL TECHNOLOGIES,DP832\r\nREADY\r\n");

      const lines = await askPort(transport, "*IDN?", "crlf");

      expect(transport.send).toHaveBeenCalledExactlyOnceWith("\r\n*IDN?\r\n");
      expect(lines).toEqual(["RIGOL TECHNOLOGIES,DP832", "READY"]);
    });

    it("refuses an answer the line lost part of, and takes the next one", async () => {
      const transport = respondingWith("RIGOL TECHNOLOGIES,DP832\r\n");
      vi.mocked(transport.send).mockImplementationOnce(() => {
        setTimeout(() => {
          transport.simulateData("RIGOL TECH");
          transport.simulateDataLoss();
          transport.simulateData("OGIES,DP832\r\n");
        }, 0);
        return Promise.resolve();
      });

      await expect(askPort(transport, "*IDN?", "crlf")).rejects.toThrow(
        "The serial line lost data during the reply",
      );
      await expect(askPort(transport, "*IDN?", "crlf")).resolves.toEqual([
        "RIGOL TECHNOLOGIES,DP832",
      ]);
    });

    it("answers no lines for a port that stays silent", async () => {
      const transport = createMockTransport();

      await expect(askPort(transport, "id", "cr")).resolves.toEqual([]);
      expect(transport.send).toHaveBeenCalledExactlyOnceWith("\rid\r");
    });

    describe("after a probe left a partial line", () => {
      const RIGOL_IDENTITY = "RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14";
      const UNDEFINED_HEADER = '-113,"Undefined header"';

      /**
       * A line-framed instrument whose input still holds the raw-REPL byte the MicroPython probe
       * sends without a line ending. It names itself to a whole `*IDN?` line and refuses any other.
       */
      function holdingStrayByte(): (payload: string) => string {
        let pending = "\x01";

        return (payload) => {
          pending += payload;
          const lines = pending.split("\r\n");
          pending = lines.pop() ?? "";
          return lines
            .map((line) => `${line === "*IDN?" ? RIGOL_IDENTITY : UNDEFINED_HEADER}\r\n`)
            .join("");
        };
      }

      // The refusal opens the quiet window, so an identity line that follows it inside the window
      // has to be waited for.
      const ARRIVALS: [string, number][] = [
        ["with the refusal", 0],
        ["50 ms after the refusal", 50],
      ];

      it.each(ARRIVALS)(
        "answers the dialog's question with the identity at the first send, arriving %s",
        async (_arrival, lineGapMs) => {
          const port = reopenablePort(holdingStrayByte(), lineGapMs);

          const lines = await askPort(port.transport, "*IDN?", "crlf");

          expect(lines).toEqual([UNDEFINED_HEADER, RIGOL_IDENTITY]);
          expect(port.openings[0].sent).toEqual(["\r\n*IDN?\r\n"]);
        },
      );

      it.each(ARRIVALS)(
        "identifies the declared instrument at its first identity command, its identity arriving %s",
        async (_arrival, lineGapMs) => {
          const port = reopenablePort(holdingStrayByte(), lineGapMs);

          const result = await identifyDeclaredInstrument(port.transport, [LAMP]);

          expect(identifiedDeclared(result).reply).toBe(RIGOL_IDENTITY);
          expect(port.openings.flatMap(({ sent }) => sent)).toEqual(["\r\n*IDN?\r\n"]);
        },
      );
    });
  });

  describe("the identity text suggested from a reply", () => {
    it.each([
      ["KIPRIM,DC310S,25011669,FV:V5.2.0", "KIPRIM", "KIPRIM,DC310S,"],
      ["RIGOL TECHNOLOGIES,DP711,DP7A0000001,00.01.05", "DP711", "RIGOL TECHNOLOGIES,DP711,"],
      ["ACME,LS-100,SN0007,1.04", "acme", "ACME,LS-100,"],
    ])("keeps the make and model of %s", (line, handshake, suggested) => {
      expect(suggestedIdentityText(line, handshake)).toBe(suggested);
    });

    it("matches another unit of the model, and not a model whose name starts the same", () => {
      const suggested = suggestedIdentityText("RIGOL TECHNOLOGIES,DP832,DP8B123,00.01.14", "DP832");

      expect(handshakeMatches("RIGOL TECHNOLOGIES,DP832,DP8B777,00.01.16", suggested)).toBe(true);
      expect(handshakeMatches("RIGOL TECHNOLOGIES,DP832A,DP8C001,00.01.16", suggested)).toBe(false);
    });

    it("keeps as many fields as the role's handshake needs", () => {
      expect(suggestedIdentityText("ACME,LS-100,SN0007,1.04", "SN0007")).toBe(
        "ACME,LS-100,SN0007,",
      );
      expect(suggestedIdentityText("ACME,LS-100,SN0007,1.04", "1.04")).toBe(
        "ACME,LS-100,SN0007,1.04",
      );
    });

    it.each([
      "CaliTool",
      "Par_REF",
      "RIGOL TECHNOLOGIES,DP832",
      "MicroPython v1.22.2 on 2024-02-22",
    ])("keeps the whole of %s, which names no serial", (line) => {
      expect(suggestedIdentityText(line, line)).toBe(line);
    });
  });
});
