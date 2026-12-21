import { afterEach, describe, expect, it, vi } from "vitest";

import { BenchModel } from "./bench-model.ts";
import type { MiniParTruth } from "./bench-model.ts";
import { arduinoFloat, MiniParConsole } from "./minipar-console.ts";
import { SerialBench } from "./serial-bench.ts";

const TRUTH: MiniParTruth = {
  slope: 1.1,
  intercept: -4.2,
  channelCoefficients: [
    0.0016, 0.0012, 0.0015, 0.0014, 0.0013, 0.0017, 0.0011, 0.0015, 0.0014, 0.0013,
  ],
  mac: "A4:CF:12:6B:3E:01",
};

function unitOnBench() {
  const bench = new BenchModel(11);
  const unit = new MiniParConsole("minipar", bench.miniParSensor(TRUTH));
  return { bench, unit };
}

/** Everything the unit prints in reply, whenever it prints it. */
function answer(unit: MiniParConsole, text: string): string {
  return unit
    .receive(text)
    .map((segment) => segment.text)
    .join("");
}

/** One LINE reply: the text, then the CRLF of the firmware's `Serial.println()`. */
function lineOf(reply: string): string {
  expect(reply.endsWith("\r\n")).toBe(true);
  return reply.slice(0, -2);
}

describe("arduinoFloat", () => {
  it.each([
    [0.96, 2, "0.96"],
    [0.005, 2, "0.01"],
    [-0.001, 2, "-0.00"],
    [-1.08, 2, "-1.08"],
    [1, 2, "1.00"],
    [Math.fround(0.961234), 6, "0.961234"],
    [12.34567, 4, "12.3457"],
    [Number.NaN, 2, "nan"],
  ])("prints %d at %d decimals as %s", (value, digits, printed) => {
    expect(arduinoFloat(value, digits)).toBe(printed);
  });
});

describe("MiniParConsole", () => {
  it("answers hello with product, version and firmware, whatever the line ending", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "hello\r\n")).toBe("MiniPAR,1.1,1.05\r\n");
    expect(answer(unit, "hello\n")).toBe("MiniPAR,1.1,1.05\r\n");
  });

  it("waits for the newline before it answers", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "hel")).toBe("");
    expect(answer(unit, "lo\n")).toBe("MiniPAR,1.1,1.05\r\n");
  });

  it("says nothing to a blank line and keeps it until a command follows", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "\n")).toBe("");
    expect(answer(unit, "battery\n")).toBe("NaN\r\n");
  });

  it("answers get_name with the default name until one is set", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "get_name\n")).toBe("NoName\r\n");
    expect(answer(unit, "set_name,Bench unit with a long name\n")).toBe("Bench unit with a l\r\n");
  });

  it("answers the bench's identity probes in their order, naming itself by its persisted name", () => {
    const bench = new BenchModel(11);
    const reference = new MiniParConsole("par-ref", bench.miniParSensor(TRUTH), TRUTH, "Par_REF");

    // The lamp supply's probe, then the tool board's, then the reference's own two.
    expect(answer(reference, "*IDN?\n")).toBe("error:unknown_command\r\n");
    expect(answer(reference, "*IDN?\n")).toBe("error:unknown_command\r\n");
    expect(answer(reference, "hello\n")).toBe("MiniPAR,1.1,1.05\r\n");
    expect(answer(reference, "get_name\n")).toBe("Par_REF\r\n");
    expect(reference.stored.name).toBe("Par_REF");
  });

  it("answers an unknown command as the firmware does", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "frobnicate\n")).toBe("error:unknown_command\r\n");
  });

  it("reads par_raw at two decimals from the light on the bench", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(600);

    const parRaw = Number(lineOf(answer(unit, "par_raw\n")));

    expect(lineOf(answer(unit, "par_raw\n"))).toMatch(/^\d+\.\d{2}$/);
    expect(Math.abs((TRUTH.slope * parRaw + TRUTH.intercept) / 600 - 1)).toBeLessThan(0.002);
  });

  it("reads par through the stored line and repeats it on request", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(600);
    answer(unit, `cal_par_slope,${TRUTH.slope}\ncal_par_intercept,${TRUTH.intercept}\n`);

    const readings = lineOf(answer(unit, "par,3\n")).split(";").map(Number);

    expect(readings).toHaveLength(3);
    for (const reading of readings) {
      expect(Math.abs(reading / 600 - 1)).toBeLessThan(0.002);
    }
  });

  it("prints spec as the model, ten basic counts at four decimals and the PAR", () => {
    const { bench, unit } = unitOnBench();
    bench.setLight(600);

    const fields = lineOf(answer(unit, "spec\n")).split(",");

    expect(fields[0]).toBe("AS7341");
    expect(fields.slice(1, 11).every((field) => /^\d+\.\d{4}$/.test(field))).toBe(true);
    expect(fields[11]).toBe("PAR");
    expect(fields[12]).toMatch(/^\d+\.\d{2}$/);
    expect(fields).toHaveLength(13);
  });

  it("reports the spectrometer settings for status", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "status\n")).toBe(
      "model=AS7341,available=1,atime=100,astep=999,gain=2\r\n",
    );
  });

  describe("without a working spectrometer", () => {
    function unitWith(spectrometer: "ProbePendingAt0x39" | "None") {
      const bench = new BenchModel(11);
      bench.setLight(600);
      return new MiniParConsole(
        "minipar",
        bench.miniParSensor(TRUTH),
        TRUTH,
        "NoName",
        spectrometer,
      );
    }

    const UNSUPPORTED = '{"spectrometer":{"error":"unsupported_device_at_0x39"}}';
    const ABSENT = '{"spectrometer":{"error":"not_available"}}';
    const RETRY_PROBE =
      "[spectrometer-debug] reason=legacy_cmd_retry attempts=3 ack=1 as7343_id_ok=1 as7343_id=0x00 as7341_id_ok=0 as7341_id=0xAB result=UnknownAt0x39 init_ok=0\r\n";

    it.each(["par_raw", "par", "spec", "spec_raw"])(
      "probes an unknown chip again on the first %s, then refuses it",
      (cmd) => {
        expect(answer(unitWith("ProbePendingAt0x39"), `${cmd}\n`)).toBe(
          `${RETRY_PROBE}${UNSUPPORTED}\r\n`,
        );
      },
    );

    it("refuses the second spectrometer command without probing again", () => {
      const unit = unitWith("ProbePendingAt0x39");
      answer(unit, "par_raw\n");

      expect(answer(unit, "spec\n")).toBe(`${UNSUPPORTED}\r\n`);
    });

    it.each(["par_raw", "par", "spec", "spec_raw"])("refuses %s with no chip at all", (cmd) => {
      expect(answer(unitWith("None"), `${cmd}\n`)).toBe(`${ABSENT}\r\n`);
    });

    it("refuses each repeat of par, the probe's line ahead of the first only", () => {
      expect(answer(unitWith("ProbePendingAt0x39"), "par,3\n")).toBe(
        `${RETRY_PROBE}${UNSUPPORTED};${UNSUPPORTED};${UNSUPPORTED}\r\n`,
      );
    });

    it("reports the chip as pending in status until a spectrometer command settles it", () => {
      const unit = unitWith("ProbePendingAt0x39");

      expect(answer(unit, "status\n")).toBe("model=ProbePendingAt0x39,available=0\r\n");
      answer(unit, "par_raw\n");
      expect(answer(unit, "status\n")).toBe("model=UnknownAt0x39,available=0\r\n");
    });

    it("reports no chip in status", () => {
      expect(answer(unitWith("None"), "spec_status\n")).toBe("model=None,available=0\r\n");
    });

    it("still answers hello and the commands that do not read the chip", () => {
      const unit = unitWith("ProbePendingAt0x39");

      expect(answer(unit, "hello\n")).toBe("MiniPAR,1.1,1.05\r\n");
      expect(answer(unit, "get_cal_par\n")).toBe("slope=1.100000,intercept=-4.200000\r\n");
      expect(answer(unit, "status\n")).toBe("model=ProbePendingAt0x39,available=0\r\n");
    });
  });

  it("echoes a written slope and intercept at two decimals while storing the full value", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "cal_par_slope,0.961234\n")).toBe("0.96\r\n");
    expect(answer(unit, "cal_par_intercept,-1.08765\n")).toBe("-1.09\r\n");
    expect(answer(unit, "get_cal_par\n")).toBe("slope=0.961234,intercept=-1.087650\r\n");
    expect(unit.stored.slope).toBe(Math.fround(0.961234));
  });

  it("refuses a slope write with no value", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "cal_par_slope\n")).toBe("error:missing_args\r\n");
    expect(answer(unit, "cal_par_slope,\n")).toBe("error:missing_args\r\n");
  });

  it("answers set_spec_coeff in JSON with the stored value at six decimals", () => {
    const { unit } = unitOnBench();

    expect(answer(unit, "set_spec_coeff,3,0.00785612\n")).toBe(
      '{"spectrometer_coeff":{"channel":3,"value":0.007856}}\r\n',
    );
    expect(unit.stored.channelCoefficients[3]).toBe(Math.fround(0.00785612));
    expect(answer(unit, "set_spec_coeff,18,1\n")).toBe(
      '{"spectrometer_coeff":{"error":"channel_out_of_range"}}\r\n',
    );
    expect(answer(unit, "set_spec_coeff,3\n")).toBe("error:missing_args\r\n");
  });

  it("lists all eighteen stored channel coefficients for get_spec_coeff", () => {
    const { unit } = unitOnBench();

    const values = lineOf(answer(unit, "get_spec_coeff\n")).split(",");

    expect(values).toHaveLength(18);
    expect(values[0]).toBe("0.001600");
    expect(values[17]).toBe("0.000000");
    expect(answer(unit, "get_spec_coeff,1\n")).toBe(
      '{"spectrometer_coeff":{"channel":1,"value":0.001200}}\r\n',
    );
  });

  it("reads its PAR through the line it holds when plugged in, which par_raw leaves out", () => {
    const bench = new BenchModel(11);
    const unit = new MiniParConsole("minipar", bench.miniParSensor(TRUTH), {
      slope: 0.96,
      intercept: -1.08,
    });
    bench.setLight(400);

    const parRaw = Number(lineOf(answer(unit, "par_raw\n")));
    const par = Number(lineOf(answer(unit, "par\n")));

    expect(par).toBeLessThan(parRaw - 10);
    expect(par).toBeCloseTo(0.96 * parRaw - 1.08, 0);
    expect(lineOf(answer(unit, "get_cal_par\n"))).toBe("slope=0.960000,intercept=-1.080000");
    expect(unit.stored.slope).toBe(Math.fround(0.96));
    expect(unit.stored.intercept).toBe(Math.fround(-1.08));
  });

  describe("on a serial bench", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** When each chunk of the unit's reply reached the page, in fake milliseconds since the write. */
    async function arrivalsOf(command: string): Promise<{ at: number; chunk: string }[]> {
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

      serial.write("minipar", command);
      await vi.advanceTimersByTimeAsync(10_000);
      return arrivals;
    }

    it("prints a single reading only after two integrations", async () => {
      const arrivals = await arrivalsOf("par_raw\n");

      expect(arrivals[0]?.at).toBeGreaterThanOrEqual(561);
      expect(arrivals.map(({ chunk }) => chunk).join("")).toMatch(/^\d+\.\d{2}\r\n$/);
    });

    it("prints each repeat as it is measured, its ';' before the next measurement", async () => {
      const arrivals = await arrivalsOf("par,3\n");
      const beforeEachPause = arrivals
        .slice(1)
        .map((arrival, index) => ({ arrival, previous: arrivals[index] }))
        .filter(({ arrival, previous }) => arrival.at - previous.at >= 561)
        .map(({ previous }) => previous.chunk);

      expect(arrivals[0]?.at).toBeGreaterThanOrEqual(561);
      expect(beforeEachPause).toHaveLength(2);
      expect(beforeEachPause.every((chunk) => chunk.endsWith(";"))).toBe(true);
      expect(arrivals.map(({ chunk }) => chunk).join("")).toMatch(
        /^\d+\.\d{2};\d+\.\d{2};\d+\.\d{2}\r\n$/,
      );
    });

    it("answers a command that measures nothing at once", async () => {
      const arrivals = await arrivalsOf("get_cal_par\n");

      expect(arrivals.at(-1)?.at).toBeLessThan(100);
    });
  });

  describe("in JSON mode", () => {
    const HELLO_FRAME =
      '{"device_name":"MiniPAR","device_version":"1.1","device_id":"A4:CF:12:6B:3E:01","device_battery":"NaN","device_firmware":1.05,"sample":[{"protocol_id":"NaN","set":[{"device":"MiniPAR","version":"1.1"}]}]}7A1E3AA1\n';

    it("answers a JSON hello inside the header naming its eFuse MAC and the footer", () => {
      const { unit } = unitOnBench();

      expect(answer(unit, '[{"label":"hello"}]\n')).toBe(HELLO_FRAME);
    });

    it("prints the MAC in upper case, as the firmware's %02X does", () => {
      const bench = new BenchModel(11);
      const unit = new MiniParConsole(
        "minipar",
        bench.miniParSensor({ ...TRUTH, mac: "a4:cf:12:6b:3e:01" }),
      );

      expect(answer(unit, '[{"label":"hello"}]\n')).toBe(HELLO_FRAME);
    });

    it("runs the commands of a protocol's set list the same way", () => {
      const { unit } = unitOnBench();

      expect(answer(unit, '[{"set":[{"label":"hello"}]}]\n')).toBe(HELLO_FRAME);
    });

    it("answers once the outermost bracket closes, however the request arrives", () => {
      const { unit } = unitOnBench();

      expect(answer(unit, '[{"label":"hel')).toBe("");
      expect(answer(unit, 'lo"}]')).toBe(HELLO_FRAME);
    });

    it("leaves LINE mode working for the next command, past the request's newline", () => {
      const { unit } = unitOnBench();

      answer(unit, '[{"label":"hello"}]\n');

      expect(answer(unit, "hello\n")).toBe("MiniPAR,1.1,1.05\r\n");
    });

    it("prints the frame and then the dispatch error for a list with no command", () => {
      const { unit } = unitOnBench();

      expect(answer(unit, '[{"note":"nothing"}]')).toBe(
        `${HELLO_FRAME.replace('{"device":"MiniPAR","version":"1.1"}', "")}{"error":"json_dispatch_failed"}\r\n`,
      );
    });
  });

  it("fails loudly on a command the firmware knows but the simulator does not answer", () => {
    const { unit } = unitOnBench();

    expect(() => answer(unit, "spec_set_gain,4\n")).toThrow(/does not answer/);
    expect(() => answer(unit, '[{"set":[{"label":"par"}]}]\n')).toThrow(/JSON protocol/);
  });

  it.each([
    "bme_status",
    "bme_set_iir,4",
    "bme_set_temp_comp,-1.5",
    "bme_get_temp_comp",
    "bme_get_tph",
    "bme_get_tph,3",
    "tph,2",
  ])("fails loudly on the BME280 command %s, which the firmware knows", (cmd) => {
    const { unit } = unitOnBench();

    expect(() => answer(unit, `${cmd}\n`)).toThrow(/does not answer/);
  });

  it.each(["bme_reset", "bme_get_tphx", "bme_get_temp_comp,1", "bme_status_x"])(
    "answers the BME280-like %s as an unknown command, as the firmware does",
    (cmd) => {
      const { unit } = unitOnBench();

      expect(answer(unit, `${cmd}\n`)).toBe("error:unknown_command\r\n");
    },
  );
});
