import { afterEach, describe, expect, it, vi } from "vitest";

import { AmbitConsole } from "./ambit-console.ts";
import type { AmbitTruth } from "./ambit-console.ts";
import { BenchModel } from "./bench-model.ts";
import { SerialBench } from "./serial-bench.ts";

const TRUTH: AmbitTruth = {
  mac: "A0:B1:C2:D3:E4:F5",
  parGain: 1.1893,
  darkBaseline: [120, 80, 15, 22, 9, 4],
};

/** What the LED sweep's setpoint writes, with the driver's line ending after it. */
const ledSetting = (level: number) => `arrun1,1,1,2,0,0,1,0,1,${level},1,\n,\n`;

function unitOnBench() {
  const bench = new BenchModel(17);
  const unit = new AmbitConsole("ambit", bench, TRUTH);
  return { bench, unit };
}

/** Everything the unit prints in reply, whenever it prints it. */
function answer(unit: AmbitConsole, text: string): string {
  return unit
    .receive(text)
    .map((segment) => segment.text)
    .join("");
}

/** A get_par or PAR reply: the PAR line, then the ten channel words. */
function parReply(reply: string): { par: number; words: string[] } {
  const [parLine, wordsLine, rest] = reply.split(/\r?\n/);
  expect(reply).toMatch(/^\d+\.\d{2}\r\n(\d+,){9}\d+\n$/);
  expect(rest).toBe("");

  return { par: Number(parLine), words: wordsLine.split(",") };
}

describe("AmbitConsole", () => {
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

    expect(reply.map(({ afterMs }) => afterMs)).toEqual([30, 250]);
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

  it("fails loudly on a command the firmware knows but the simulator does not answer", () => {
    const { unit } = unitOnBench();

    expect(() => answer(unit, "temp\n")).toThrow(/does not answer/);
    expect(() => answer(unit, '{"command":"get_par"}\n')).toThrow(/does not answer/);
    expect(() => answer(unit, '[{"label":"par"}]\n')).toThrow(/does not answer/);
  });

  describe("on a serial bench", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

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
  });
});
