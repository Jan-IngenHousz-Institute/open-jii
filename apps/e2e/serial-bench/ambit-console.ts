// Follows the Ambit firmware at 18ebf07 (tag v1.4.0): the text console in src/do_command.h and
// its router in src/ambit-1.ino, PAR in src/src/as7341/spec_meas.cpp, the stored values and boot
// dump in src/nvs1.cpp and src/calibration_math.h, and INFO in src/frontend_json.cpp.
//
// It models a unit that does not reset when its port opens, so it says nothing until written to.
// How the app identifies a unit that does reset on open is untested. The firmware's notes record a
// bench unit that power-cycles when its port opens (plans/DETERMINISTIC_ADPD.md:348-349).
import type { BenchModel, SpectralSensor } from "./bench-model.ts";
import { arduinoFloat } from "./minipar-console.ts";
import type { ReplySegment, SimulatedUnit } from "./serial-bench.ts";

/** tools/version.py injects the release tag, so a CI build of v1.4.0 reports this. */
const FIRMWARE_VERSION = "1.4.0";
const DEFAULT_NAME = "AmbitV003";

/** SPEC_WEIGHT per channel in wavelength order (F1..F8, NIR, Clear), and PAR_OFFSET. */
const SPEC_WEIGHT = [12, 10, 11, 10, 10, 9, 7, 4, 1, 1];
const PAR_OFFSET = 4;
const NIR = 8;

/** SPEC_ATIME 99 and SPEC_ASTEP 499: the chip's full scale, and 2.78 us per step. */
const SPEC_FULL_SCALE = (99 + 1) * (499 + 1);
const EXPOSURE_MS = SPEC_FULL_SCALE * 2.78e-3;
/** get_PAR takes one exposure per SMUX bank. */
const READING_MS = 2 * EXPOSURE_MS;

/** Four 64-point blocks at 100 Hz, as fluor_offset() in PAM.cpp measures them. */
const BASELINE_MS = (4 * 64 * 1000) / 100;
const BOOT_DELAY_MS = 250;

/** The calibration_math.h bounds, compared in float as the firmware does. */
const SPEC_COEFFICIENT_MIN = Math.fround(0.05);
const SPEC_COEFFICIENT_MAX = 100;
const ACTINIC_COEFFICIENT_MIN = Math.fround(0.01);
const ACTINIC_COEFFICIENT_MAX = 1;
const ADPD_CHANNELS = 6;
const MAX_ADPD_BASELINE = 0xff_ffff;
const MAX_S630_BASELINE = 400;

/** `char choose[50]` and the 25-byte argument buffers each keep one byte for the terminator. */
const TOKEN_MAX_CHARS = 49;
const ARG_MAX_CHARS = 24;

/** PAM.h's codes and limits for an array run printed to the console. */
const ARR_TRIG_BAD_LINE = -2;
const ARR_TRIG_PLOT_RATE = -7;
const TRIG_PLOT_MAX_HZ = 50;
const ARRAY_LINE_VALUES = 8;
const MAX_ARRAY_LINES = 16;
/**
 * Before the first edge: the 5 ms arm settle, then the dark warm-up (kTrigWarmupDark), which
 * re-arms dark, fires three sequences of about 410 us each and re-arms lit, each re-arm another
 * 5 ms settle.
 */
const FIRST_EDGE_MS = 3 * 5 + 3 * 0.41;
/** run_arr_trigger() lights the LED only above this level and drives it off at or below it. */
const LED_OFF_MAX_LEVEL = 3;

/** The leaf temperature a plotted sample carries; the bench has no leaf to warm. */
const LEAF_TEMPERATURE_C = 25;

/**
 * The commit's date stands in for the build's, in `__DATE__`'s form: the month, the day padded
 * with a space to two characters, and the year.
 */
const FIRMWARE_DATE = "Oct  6 2026";
/** ambit-fw-v1.4.0.bin, 449,712 bytes, as the release commit's message records. */
const SKETCH_SIZE = 449_712;
/** Placeholder: the MLX90632's EEPROM constants, which the bench does not model. */
const MLX_COEFFICIENTS = Array.from({ length: 14 }, () => 0);

/**
 * What the ESP32-C3's ROM prints over a UART bridge when esp_restart() resets it, before the
 * firmware runs. The reset reason is the one the firmware's bench notes record for
 * esp_restart(). The ROM is not in the firmware repo, so the addresses, load lengths and line
 * endings are placeholders.
 */
const ROM_LOG = [
  "ESP-ROM:esp32c3-api1-20210207",
  "Build:Feb  7 2021",
  "rst:0x3 (RTC_SW_SYS_RST),boot:0xc (SPI_FAST_FLASH_BOOT)",
  "Saved PC:0x40380000",
  "SPIWP:0xee",
  "mode:DIO, clock div:1",
  "load:0x3fcd5810,len:0x438",
  "load:0x403cc710,len:0x91c",
  "load:0x403ce710,len:0x25b0",
  "entry 0x403cc710",
]
  .map((line) => `${line}\n`)
  .join("");
const ROM_LOG_MS = 30;

/** Verbs a v1.4.0 release build knows. Those not answered below fail loudly rather than guess. */
const KNOWN_VERBS = new Set([
  "ww",
  "ff",
  "set_currents",
  "set_gains",
  "mlxee",
  "mlx",
  "temp",
  "clean_nvs",
  "tttt",
  "arrun",
  "arrun2",
  "arrunt",
  "arrunt1",
  "arrunt2",
  "q",
  "awake",
  "r",
  "w",
  "a",
  "aa",
  "set_name",
  "set_emit",
  "set_spec_offset",
  "set_spec_sens",
  "set_par_weight",
  "set_par_slope",
  "set_par_icept",
  "get_spec_cal",
  "check",
  "test",
  "test1",
]);

/** What frontend_json_register() puts in the JSON command table. */
const JSON_COMMANDS = new Set([
  "hello",
  "INFO",
  "temp",
  "get_par",
  "PAR",
  "set_currents",
  "set_gains",
  "get_currents",
  "get_gains",
  "arrun",
  "arrunt",
]);

const f32 = Math.fround;

/** What a simulated Ambit truly is, which its factory calibration has to recover. */
export interface AmbitTruth {
  /** The eFuse MAC in the uppercase colon form INFO and the traces report, byte zero first. */
  mac: string;
  /** Reference PAR = parGain * the PAR `get_par` reads, the value `set_spec` stores. */
  parGain: number;
  /** The six ADPD dark counts `baseline` measures, S630 first. */
  darkBaseline: readonly number[];
}

interface Verb {
  run: () => ReplySegment[];
}

const now = (text: string): ReplySegment[] => [{ afterMs: 0, text }];

/** C's strtod over an argument buffer: the leading number, or zero when there is none. */
function strtod(text: string): number {
  const parsed = Number.parseFloat(text);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** C's atol. */
function atol(text: string): number {
  const parsed = Number.parseInt(text, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** `%f`: six decimals. */
const printfFloat = (value: number): string => value.toFixed(6);

/** parse_adpd_baseline_value(): a whole, non-negative count no wider than 24 bits. */
function parseBaselineValue(text: string): number | null {
  const isNumber = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(text);
  if (!isNumber) return null;

  const parsed = Number(text.trim());
  const isCount =
    Number.isFinite(parsed) &&
    parsed >= 0 &&
    parsed <= MAX_ADPD_BASELINE &&
    Math.floor(parsed) === parsed;
  return isCount ? parsed : null;
}

/** An Ambit's USB console, reading its light through a spectral chip on the bench. */
export class AmbitConsole implements SimulatedUnit {
  private rx = "";
  private readonly sensor: SpectralSensor;
  private readonly name = DEFAULT_NAME;
  private specCoefficient = f32(1);
  private actinicCoefficient = f32(0.1);
  private baseline: number[] = Array.from({ length: ADPD_CHANNELS }, () => 0);
  private ledLevel = 0;

  private readonly verbs = new Map<string, Verb>([
    ["hello", { run: () => now(`NEW ${this.name} Ready FW:${FIRMWARE_VERSION}\r\n`) }],
    ["get_par", { run: () => this.readPar(1) }],
    ["PAR", { run: () => this.readPar(this.specCoefficient) }],
    ["baseline", { run: () => this.measureBaseline() }],
    ["set_baseline", { run: () => this.setBaseline() }],
    ["arrun1", { run: () => this.arrun1() }],
    ["set_spec", { run: () => this.setSpec() }],
    ["set_act", { run: () => this.setActinic() }],
    ["reboot", { run: () => this.reboot() }],
  ]);

  /** The unit holds the firmware's defaults until something writes it. */
  constructor(
    readonly id: string,
    bench: BenchModel,
    private readonly truth: AmbitTruth,
  ) {
    this.sensor = bench.miniParSensor({
      slope: truth.parGain,
      intercept: 0,
      channelCoefficients: SPEC_WEIGHT.map((weight, channel) =>
        channel < NIR
          ? weight * 0.006 * PAR_OFFSET
          : channel === NIR
            ? -weight * 0.0075 * PAR_OFFSET
            : 0,
      ),
      mac: truth.mac,
    });
  }

  /** What the unit holds now, at the float precision it stores. */
  get stored() {
    return {
      specCoefficient: this.specCoefficient,
      actinicCoefficient: this.actinicCoefficient,
      baseline: [...this.baseline],
      ledLevel: this.ledLevel,
    };
  }

  /**
   * The router reads one command at a time from whatever has arrived. A verb's arguments are
   * read past the line's end until a comma or a 10 ms pause, and a write arrives whole, so an
   * argument ends with the write; a command word still waiting for its terminator waits on.
   */
  receive(text: string): ReplySegment[] {
    this.rx += text;
    const output: ReplySegment[] = [];

    for (;;) {
      const first = this.rx.charAt(0);
      if (first === "") break;

      if (first.charCodeAt(0) > 127) {
        this.rx = "";
        throw new Error("The simulated Ambit does not answer the Ambyte's binary protocol");
      }

      if (first === "{" || first === "[") {
        const frame = this.takeJsonFrame();
        if (frame === null) break;
        output.push(...this.handleJson(frame));
        continue;
      }

      const token = this.takeToken();
      if (token === null) break;
      output.push(...this.doCommand(token));
    }

    return output;
  }

  /** Serial_Input_Chars(choose, ":,\n", 200, 49), which skips a carriage return. */
  private takeToken(): string | null {
    let token = "";

    for (let index = 0; index < this.rx.length; index++) {
      const c = this.rx.charAt(index);
      if (":,\n".includes(c)) {
        this.rx = this.rx.slice(index + 1);
        return token;
      }
      if (c === "\r") continue;

      token += c;
      if (token.length >= TOKEN_MAX_CHARS) {
        this.rx = this.rx.slice(index + 1);
        return token.slice(0, TOKEN_MAX_CHARS - 1);
      }
    }

    return null;
  }

  /** Serial_Input_Chars for an argument: up to a terminator, line breaks skipped. */
  private takeArg(terminators = ",", maxChars = ARG_MAX_CHARS): string {
    let arg = "";

    for (let index = 0; index < this.rx.length; index++) {
      const c = this.rx.charAt(index);
      if (terminators.includes(c)) {
        this.rx = this.rx.slice(index + 1);
        return arg;
      }
      if (c === "\r" || c === "\n") continue;

      arg += c;
      if (arg.length >= maxChars) {
        this.rx = this.rx.slice(index + 1);
        return arg.slice(0, maxChars - 1);
      }
    }

    this.rx = "";
    return arg;
  }

  /** Serial_Input_Double: an empty argument is NaN. */
  private takeDouble(): number {
    const arg = this.takeArg();
    return arg.length === 0 ? Number.NaN : strtod(arg);
  }

  private takeLong(): number {
    return atol(this.takeArg());
  }

  private doCommand(raw: string): ReplySegment[] {
    // Control characters end the command where they stand.
    const printable = /^[\x20-\x7e]*/.exec(raw)?.[0] ?? "";
    const startsAlphanumeric = /^[A-Za-z0-9]/.test(printable);
    if (!startsAlphanumeric) {
      return [];
    }

    const verb = this.verbs.get(printable);
    if (verb !== undefined) {
      return verb.run();
    }

    if (KNOWN_VERBS.has(printable)) {
      throw new Error(`The simulated Ambit does not answer "${printable}" yet`);
    }
    return now("BAD COMMAND\r\n");
  }

  /** get_PAR(): the weighted counts in a uint32, scaled through a float. */
  private readPar(multiplier: number): ReplySegment[] {
    const counts = this.sensor
      .rawCounts(1)
      .map((count) => Math.min(SPEC_FULL_SCALE, count))
      .slice(0, SPEC_WEIGHT.length);

    const weightedSum = counts
      .slice(0, NIR)
      .reduce((sum, count, channel) => sum + count * (SPEC_WEIGHT[channel] ?? 0), 0);
    const nirWeighted = (counts[NIR] ?? 0) * (SPEC_WEIGHT[NIR] ?? 0);
    const calcPar = f32(f32(weightedSum) * 0.006 - nirWeighted * 0.0075);
    const par = f32(calcPar * PAR_OFFSET);

    const words = counts.map((count, channel) =>
      Math.min(0xffff, count * (SPEC_WEIGHT[channel] ?? 0)),
    );
    return [
      {
        afterMs: READING_MS,
        text: `${arduinoFloat(par * multiplier)}\r\n${words.join(",")}\n`,
      },
    ];
  }

  private measureBaseline(): ReplySegment[] {
    const shouldSave = (this.takeLong() & 0xff) === 1;
    const counts = this.truth.darkBaseline;
    const vector = `${counts.join(",")}\n`;

    if (!shouldSave) {
      return [{ afterMs: BASELINE_MS, text: vector }];
    }

    const isTooHigh = (counts[0] ?? 0) > MAX_S630_BASELINE;
    if (!isTooHigh) {
      this.baseline = [...counts];
    }
    return [
      {
        afterMs: BASELINE_MS,
        text: `${vector}${isTooHigh ? "Baseline too high" : "Baseline saved and verified"}\r\n`,
      },
    ];
  }

  /** Six strictly parsed counts, all read before any is judged. */
  private setBaseline(): ReplySegment[] {
    const values = Array.from({ length: ADPD_CHANNELS }, () => parseBaselineValue(this.takeArg()));
    const counts = values.filter((value): value is number => value !== null);

    const isValid = counts.length === ADPD_CHANNELS && (counts[0] ?? 0) <= MAX_S630_BASELINE;
    if (!isValid) {
      return now("Baseline rejected\r\n");
    }

    this.baseline = counts;
    return now("Baseline saved and verified\r\n");
  }

  /** A stored gain is acknowledged with silence; only a refusal prints. */
  private setSpec(): ReplySegment[] {
    const value = f32(this.takeDouble());
    const isValid =
      Number.isFinite(value) && value >= SPEC_COEFFICIENT_MIN && value <= SPEC_COEFFICIENT_MAX;
    if (!isValid) {
      return now("PAR coefficient rejected\r\n");
    }

    this.specCoefficient = value;
    return [];
  }

  private setActinic(): ReplySegment[] {
    const value = f32(this.takeDouble());
    const isValid =
      Number.isFinite(value) && value > ACTINIC_COEFFICIENT_MIN && value <= ACTINIC_COEFFICIENT_MAX;
    if (!isValid) {
      return now("Actinic coefficient rejected\r\n");
    }

    this.actinicCoefficient = value;
    return [];
  }

  /**
   * console_arrunt() in the PLOTTING sink, then "Done". Answered for single lines of type 2,
   * the shape a bench drives the LED with: one plotted sample per pulse, the first right after
   * the warm-up and the rest a period apart, so N pulses take N - 1 periods.
   */
  private arrun1(): ReplySegment[] {
    const lineCount = this.takeLong();
    const persist = this.takeLong() & 0xff;
    if (lineCount < 1 || lineCount > MAX_ARRAY_LINES) {
      return now(`ERROR arrun1 ${ARR_TRIG_BAD_LINE}\nDone\r\n`);
    }

    const values = Array.from(
      { length: lineCount * ARRAY_LINE_VALUES },
      () => this.takeLong() & 0xff,
    );
    const [type, farRed, pulsesHigh, pulsesLow, rateHigh, rateLow, actinic] = values;
    const pulses = (pulsesHigh << 8) + pulsesLow;
    const rateHz = (rateHigh << 8) + rateLow;

    const isPlainLedLine = lineCount === 1 && type === 2 && farRed === 0 && pulses > 0;
    if (!isPlainLedLine || rateHz === 0) {
      throw new Error(`The simulated Ambit does not run the array ${values.join(",")} yet`);
    }
    if (rateHz > TRIG_PLOT_MAX_HZ) {
      return now(`ERROR arrun1 ${ARR_TRIG_PLOT_RATE}\nDone\r\n`);
    }

    const isLit = actinic > LED_OFF_MAX_LEVEL;
    this.ledLevel = persist === 1 && isLit ? actinic : 0;

    // No leaf sits on the bench, so the reference is zero and the firmware plots S:0, R:1.
    const sample = `T:${LEAF_TEMPERATURE_C.toFixed(3)},F:0.0000,S:0,R:1,Sun:0,L:0\n`;
    const periodMs = 1000 / rateHz;
    const plotted = Array.from({ length: pulses }, (_, pulse) => ({
      afterMs: pulse === 0 ? FIRST_EDGE_MS : periodMs,
      text: sample,
    }));
    return [...plotted, { afterMs: 0, text: "Done\r\n" }];
  }

  /** ESP.restart(): the ROM log, then the boot prints what load_info_from_nvs(true) reads back. */
  private reboot(): ReplySegment[] {
    this.ledLevel = 0;
    const macDigits = this.truth.mac.split(":").reverse().join("").toLowerCase();
    const channels = this.baseline.join("\t");
    const mlx = MLX_COEFFICIENTS.map((coefficient) => `${coefficient}\t`).join("");

    const dump = [
      "BOOT\r\n",
      `${BOOT_DELAY_MS * 1000}\r\n`,
      `Metadata: lon:${printfFloat(1)}\tlat:${printfFloat(1)}\talt:${printfFloat(1)}\ttime:0\tacc:${printfFloat(1)}\tvacc:${printfFloat(1)}\tinfo1:New_Ambit\tx:${printfFloat(0)}\ty:${printfFloat(0)}\tz:${printfFloat(0)}\n`,
      `Calibration: Name:${this.name}\tActinic:${printfFloat(this.actinicCoefficient)}\tSpec:${printfFloat(this.specCoefficient)}\tEmit:${printfFloat(1)}\tSun:${printfFloat(1)}\tTemp_offset:${printfFloat(0)}\tTemp_slope:${printfFloat(1)}\n`,
      "Calibration: Act_50:5\tAct_100:4\tAct_150:3\tAct_200:2\tAct_250:1\n",
      `Calibration: ADPD: ${channels}\n`,
      `MLX: ${mlx}\n`,
      `FW: MAC:${macDigits}\tSize:${SKETCH_SIZE}\tDate:${FIRMWARE_DATE}\n`,
      `FW: ${FIRMWARE_VERSION}\n`,
    ].join("");

    return [
      { afterMs: ROM_LOG_MS, text: ROM_LOG },
      { afterMs: BOOT_DELAY_MS, text: dump },
    ];
  }

  /** ojii::poll(): a string-aware count of braces and brackets, carriage returns dropped. */
  private takeJsonFrame(): string | null {
    let frame = "";
    let depth = 0;
    let isInString = false;
    let previous = "";

    for (let index = 0; index < this.rx.length; index++) {
      const c = this.rx.charAt(index);
      if (c === "\r") continue;
      frame += c;

      if (c === '"' && previous !== "\\") isInString = !isInString;
      if (!isInString) {
        if (c === "{" || c === "[") depth++;
        else if (c === "}" || c === "]") depth--;
      }
      previous = c;

      if (!isInString && depth === 0) {
        // The poll drops the line break that follows a frame.
        this.rx = this.rx.slice(index + 1).replace(/^[\r\n]+/, "");
        return frame;
      }
    }

    return null;
  }

  /** handle_json(): a `{"command": ...}` object takes the generic contract's one-line reply. */
  private handleJson(frame: string): ReplySegment[] {
    let request: unknown;
    try {
      request = JSON.parse(frame);
    } catch {
      throw new Error(`The simulated Ambit does not answer the malformed JSON ${frame} yet`);
    }

    const command =
      typeof request === "object" && request !== null && "command" in request
        ? request.command
        : undefined;
    if (typeof command !== "string") {
      throw new Error("The simulated Ambit does not answer a JSON measurement envelope yet");
    }

    if (command === "INFO") {
      const data = {
        device_name: this.name,
        device_type: "ambit",
        device_id: this.truth.mac,
        firmware_version: FIRMWARE_VERSION,
      };
      return now(`${JSON.stringify({ status: "success", data })}\n`);
    }
    if (JSON_COMMANDS.has(command)) {
      throw new Error(`The simulated Ambit does not answer the JSON command "${command}" yet`);
    }
    return now(`${JSON.stringify({ status: "error", error: "unknown_command", command })}\n`);
  }
}
