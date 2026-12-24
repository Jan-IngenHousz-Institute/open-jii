import { describe, expect, it, vi } from "vitest";

import type { MockTransport } from "../driver/testing/mock-transport.ts";
import { createMockTransport } from "../driver/testing/mock-transport.ts";
import { KIPRIM_COMMANDS } from "./kiprim/commands.ts";
import {
  BENCH_INSTRUMENTS,
  BENCH_PROBE_TIMEOUT_MS,
  benchInstrumentForHandshake,
  identifyBenchInstrument,
} from "./registry.ts";
import type { BenchIdentification, BenchUnrecognised } from "./registry.ts";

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
});
