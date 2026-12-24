// Follows the MiniPAR firmware at 7bc7716, Firmware/src/app/commands.cpp, with its line loop in Firmware/src/main.cpp
// and the frame footer in Firmware/include/app/device_config.h.
import type { SpectralSensor } from "./bench-model.ts";
import type { ReplySegment, SimulatedUnit } from "./serial-bench.ts";

const PRODUCT = "MiniPAR";
const VERSION = "1.1";
const FIRMWARE = "1.05";
const MODEL = "AS7341";
const STORED_CHANNELS = 18;
const NAME_MAX_CHARS = 19;
const DEFAULT_NAME = "NoName";
const FRAME_FOOTER = "7A1E3AA1";

/** The AS7341 as the firmware initialises it: ATIME 100, ASTEP 999, gain register 2 (2x). */
const ATIME = 100;
const ASTEP = 999;
const GAIN_REGISTER = 2;
/** Register n above zero is a gain of 2^(n-1). */
const GAIN = 2 ** (GAIN_REGISTER - 1);
/**
 * One reading is two SMUX passes (as7341_api.cpp), each one integration of
 * (ATIME + 1) * (ASTEP + 1) * 2.78 us, about 281 ms at these settings.
 */
const READING_MS = 2 * (ATIME + 1) * (ASTEP + 1) * 2.78e-3;

const f32 = Math.fround;

/** Arduino's `Print::printFloat`: round half up at `digits`, then print digit by digit. */
export function arduinoFloat(value: number, digits = 2): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return "inf";
  if (Math.abs(value) > 4_294_967_040) return "ovf";

  const sign = value < 0 ? "-" : "";
  let number = Math.abs(value);
  let rounding = 0.5;
  for (let i = 0; i < digits; i++) rounding /= 10;
  number += rounding;

  const integer = Math.trunc(number);
  let remainder = number - integer;
  let fraction = "";
  for (let i = 0; i < digits; i++) {
    remainder *= 10;
    const digit = Math.trunc(remainder);
    fraction += String(digit);
    remainder -= digit;
  }
  return digits > 0 ? `${sign}${integer}.${fraction}` : `${sign}${integer}`;
}

/** C's atof and atoi: the leading number, or zero when there is none. */
function atof(text: string): number {
  const parsed = Number.parseFloat(text);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function atoi(text: string): number {
  const parsed = Number.parseInt(text, 10);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** The trailing ",<count>" of par, spec and tph; none, or below one, is one. */
function repeatCount(cmd: string): number {
  const comma = cmd.indexOf(",");
  if (comma < 0) return 1;
  const count = atoi(cmd.slice(comma + 1));
  return count < 1 ? 1 : count;
}

/** The BME280 setters the firmware matches by prefix. */
const BME_SETTERS = [
  "bme_set_temp_enable",
  "bme_set_press_enable",
  "bme_set_hum_enable",
  "bme_set_temp_oversample",
  "bme_set_press_oversample",
  "bme_set_hum_oversample",
  "bme_set_iir",
  "bme_set_continuous",
  "bme_set_temp_comp",
];

/** The firmware's spectrometer state, by the name its status prints. */
type SpectrometerModel = "AS7341" | "ProbePendingAt0x39" | "UnknownAt0x39" | "None";

/**
 * What the boot probe leaves: the AS7341 it drives, a chip at 0x39 that answers with an id it
 * does not know, or nothing. The firmware settles the unknown chip only on the first
 * spectrometer command.
 */
export type SpectrometerAtBoot = Exclude<SpectrometerModel, "UnknownAt0x39">;

const UNSUPPORTED_REFUSAL = '{"spectrometer":{"error":"unsupported_device_at_0x39"}}';
const NOT_AVAILABLE_REFUSAL = '{"spectrometer":{"error":"not_available"}}';

/**
 * printDetectionDebug() after the retry probe, which the firmware builds with detection debug
 * on. The attempts and ids are those of one plausible unknown chip on a 100 kHz bus.
 */
const RETRY_PROBE_DEBUG_LINE =
  "[spectrometer-debug] reason=legacy_cmd_retry attempts=3 ack=1 as7343_id_ok=1 as7343_id=0x00 as7341_id_ok=0 as7341_id=0xAB result=UnknownAt0x39 init_ok=0";

/** The line the firmware keeps in flash: par = slope * par_raw + intercept. */
export interface ParLine {
  slope: number;
  intercept: number;
}

interface ConsoleCommand {
  matches: (cmd: string) => boolean;
  run: (cmd: string) => string | ReplySegment[];
}

/** One entry of a JSON protocol's command list. */
interface ProtocolEntry {
  label: string;
  repeats: number;
}

/** ArduinoJson's `obj["key"].as<JsonArray>()`: the array, or nothing. */
function arrayOf(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A MiniPAR's serial console, reading its light through a sensor on the bench. LINE mode answers
 * the console commands; JSON mode answers `hello`, inside the envelope the firmware frames every
 * JSON reply with.
 */
export class MiniParConsole implements SimulatedUnit {
  private rx = "";
  private mode: "unknown" | "line" | "json" = "unknown";
  private braceDepth = 0;
  private bracketDepth = 0;
  private inString = false;
  private prev = "";
  private slope: number;
  private intercept: number;
  private name: string;
  private spectrometer: SpectrometerModel;
  private readonly parCoefficients: number[];

  /** Firmware order matters: the first command whose test passes runs. */
  private readonly commands: ConsoleCommand[] = [
    { matches: (cmd) => cmd === "hello", run: () => `${PRODUCT},${VERSION},${FIRMWARE}` },
    { matches: (cmd) => cmd === "battery", run: () => "NaN" },
    { matches: (cmd) => cmd === "i2c_scan", run: (cmd) => this.notSimulated(cmd) },
    {
      matches: (cmd) => cmd === "spec" || cmd.startsWith("spec,"),
      run: (cmd) => this.measured(repeatCount(cmd), () => this.spec()),
    },
    { matches: (cmd) => cmd === "spec_raw", run: () => this.measured(1, () => this.specRaw()) },
    { matches: (cmd) => cmd.startsWith("set_led"), run: (cmd) => this.notSimulated(cmd) },
    { matches: (cmd) => cmd.startsWith("spec_flash"), run: (cmd) => this.notSimulated(cmd) },
    { matches: (cmd) => cmd.startsWith("spec_set_atime"), run: (cmd) => this.notSimulated(cmd) },
    { matches: (cmd) => cmd.startsWith("spec_set_astep"), run: (cmd) => this.notSimulated(cmd) },
    { matches: (cmd) => cmd.startsWith("spec_set_gain"), run: (cmd) => this.notSimulated(cmd) },
    { matches: (cmd) => cmd === "spec_status" || cmd === "status", run: () => this.status() },
    {
      matches: (cmd) => cmd === "par_raw",
      run: () => this.measured(1, () => arduinoFloat(this.parRaw())),
    },
    {
      matches: (cmd) => cmd === "par" || cmd.startsWith("par,"),
      run: (cmd) => this.measured(repeatCount(cmd), () => arduinoFloat(this.par())),
    },
    {
      matches: (cmd) => cmd.startsWith("cal_par_slope"),
      run: (cmd) =>
        this.writeScalar(cmd, (value) => {
          this.slope = value;
        }),
    },
    {
      matches: (cmd) => cmd.startsWith("cal_par_intercept"),
      run: (cmd) =>
        this.writeScalar(cmd, (value) => {
          this.intercept = value;
        }),
    },
    {
      matches: (cmd) => cmd === "get_cal_par",
      run: () =>
        `slope=${arduinoFloat(this.slope, 6)},intercept=${arduinoFloat(this.intercept, 6)}`,
    },
    { matches: (cmd) => cmd.startsWith("set_name"), run: (cmd) => this.setName(cmd) },
    { matches: (cmd) => cmd.startsWith("get_name"), run: () => this.name },
    { matches: (cmd) => cmd.startsWith("set_spec_coeff"), run: (cmd) => this.setSpecCoeff(cmd) },
    { matches: (cmd) => cmd.startsWith("get_spec_coeff"), run: (cmd) => this.getSpecCoeff(cmd) },
    {
      matches: (cmd) =>
        cmd === "bme_status" ||
        BME_SETTERS.some((setter) => cmd.startsWith(setter)) ||
        cmd === "bme_get_temp_comp" ||
        cmd === "bme_get_tph" ||
        cmd.startsWith("bme_get_tph,") ||
        cmd === "tph" ||
        cmd.startsWith("tph,") ||
        cmd.startsWith("delay_ms") ||
        cmd === "reboot",
      run: (cmd) => this.notSimulated(cmd),
    },
  ];

  /**
   * The unit stores the channel coefficients its sensor was built with, as if an earlier
   * spectral calibration had written them, and the line it holds when plugged in, which the
   * firmware reloads from flash at boot. Without one it holds the firmware's default line.
   * A bench tells two references apart by the name each was given, which flash keeps too.
   * A unit whose spectrometer did not start at boot refuses every command that reads it.
   */
  constructor(
    readonly id: string,
    private readonly sensor: SpectralSensor,
    heldLine: ParLine = { slope: 1, intercept: 0 },
    persistedName = DEFAULT_NAME,
    spectrometerAtBoot: SpectrometerAtBoot = MODEL,
  ) {
    this.name = persistedName.slice(0, NAME_MAX_CHARS);
    this.spectrometer = spectrometerAtBoot;
    this.parCoefficients = Array.from({ length: STORED_CHANNELS }, (_, index) =>
      f32(sensor.truth.channelCoefficients[index] ?? 0),
    );
    this.slope = f32(heldLine.slope);
    this.intercept = f32(heldLine.intercept);
  }

  /** What the unit holds now, at the float precision it stores. */
  get stored() {
    return {
      slope: this.slope,
      intercept: this.intercept,
      channelCoefficients: [...this.parCoefficients],
      name: this.name,
    };
  }

  receive(text: string): ReplySegment[] {
    const output: ReplySegment[] = [];
    for (const c of text) {
      if (c === "\r") continue;
      this.rx += c;

      if (this.mode === "unknown") {
        const first = this.rx.trimStart().charAt(0);
        if (first === "{" || first === "[") {
          this.mode = "json";
        } else if (first !== "") {
          this.mode = "line";
        }
      }

      if (this.mode === "json") {
        if (this.trackJson(c)) {
          const json = this.rx.trim();
          this.reset();
          output.push(...this.handleJson(json));
        }
        continue;
      }

      if (this.mode === "line" && c === "\n") {
        const cmd = this.rx.trim();
        this.reset();
        if (cmd.length > 0) {
          output.push(...this.handle(cmd));
        }
        output.push({ afterMs: 0, text: "\r\n" });
      }
    }
    return output;
  }

  private reset(): void {
    this.rx = "";
    this.mode = "unknown";
    this.braceDepth = 0;
    this.bracketDepth = 0;
    this.inString = false;
    this.prev = "";
  }

  /** The firmware's brace and bracket count: true once the outermost one closes. */
  private trackJson(c: string): boolean {
    if (c === '"' && this.prev !== "\\") {
      this.inString = !this.inString;
    }
    if (!this.inString) {
      if (c === "{") this.braceDepth++;
      else if (c === "}") this.braceDepth--;
      else if (c === "[") this.bracketDepth++;
      else if (c === "]") this.bracketDepth--;
    }
    this.prev = c;
    return !this.inString && this.braceDepth === 0 && this.bracketDepth === 0;
  }

  /**
   * handleJsonProtocol(): the header naming the unit by its eFuse MAC, each listed command's
   * JSON reply joined by commas, then the footer. A list with no command still prints the frame,
   * then main.cpp's dispatch error.
   */
  private handleJson(json: string): ReplySegment[] {
    let doc: unknown;
    try {
      doc = JSON.parse(json);
    } catch {
      return this.notSimulated(json);
    }

    const entries = this.protocolEntries(doc);
    const replies = entries.flatMap(({ label, repeats }) =>
      Array.from({ length: repeats }, () => this.handleJsonCommand(label)),
    );
    const frame = `${this.jsonHeader()}${replies.join(",")}]}]}${FRAME_FOOTER}\n`;
    const dispatchFailed = entries.length === 0 ? '{"error":"json_dispatch_failed"}\r\n' : "";

    return [{ afterMs: 0, text: `${frame}${dispatchFailed}` }];
  }

  /** The command list the firmware runs: every `set` of an array, else the array itself, else an object's first array. */
  private protocolEntries(doc: unknown): ProtocolEntry[] {
    if (Array.isArray(doc)) {
      const sets = doc.flatMap((entry) => (isObject(entry) ? (arrayOf(entry.set) ?? []) : []));
      const fromSets = this.labelled(sets);
      return fromSets.length > 0 ? fromSets : this.labelled(doc);
    }
    if (isObject(doc)) {
      const list = Object.values(doc)
        .map(arrayOf)
        .find((value) => value !== undefined);
      return this.labelled(list ?? []);
    }
    return [];
  }

  private labelled(list: unknown[]): ProtocolEntry[] {
    return list.flatMap((entry) => {
      if (!isObject(entry) || typeof entry.label !== "string") return [];
      const repeats = typeof entry.protocol_repeats === "number" ? entry.protocol_repeats : 1;
      return [{ label: entry.label, repeats: repeats === 0 ? 1 : repeats }];
    });
  }

  /** serial_string_init(): the eFuse MAC printed `%02X:%02X:%02X:%02X:%02X:%02X`. */
  private jsonHeader(): string {
    const mac = this.sensor.truth.mac.toUpperCase();
    return `{"device_name":"${PRODUCT}","device_version":"${VERSION}","device_id":"${mac}","device_battery":"NaN","device_firmware":${FIRMWARE},"sample":[{"protocol_id":"NaN","set":[`;
  }

  private handleJsonCommand(label: string): string {
    if (label === "hello") {
      return `{"device":"${PRODUCT}","version":"${VERSION}"}`;
    }
    throw new Error(`The simulated MiniPAR does not answer "${label}" in the JSON protocol yet`);
  }

  private handle(cmd: string): ReplySegment[] {
    const command = this.commands.find((candidate) => candidate.matches(cmd));
    const reply = command === undefined ? "error:unknown_command" : command.run(cmd);
    return typeof reply === "string" ? [{ afterMs: 0, text: reply }] : reply;
  }

  private notSimulated(cmd: string): never {
    throw new Error(`The simulated MiniPAR does not answer "${cmd}" yet`);
  }

  /**
   * Each reading is printed as soon as it is taken; printRepeated prints the ';' before it
   * measures the next. Without a chip each repeat prints the refusal and measures nothing.
   */
  private measured(count: number, printOne: () => string): ReplySegment[] {
    if (this.spectrometer !== MODEL) {
      const refusals = Array.from({ length: count }, () => this.refusal());
      return [{ afterMs: 0, text: refusals.join(";") }];
    }

    return Array.from({ length: count }, (_, index) => ({
      afterMs: READING_MS,
      text: `${printOne()}${index < count - 1 ? ";" : ""}`,
    }));
  }

  /** spectrometerPrepareLegacyCommand() on a unit whose chip did not start. */
  private refusal(): string {
    const retryProbe = this.spectrometer === "ProbePendingAt0x39" ? this.probeAgain() : "";
    return this.spectrometer === "UnknownAt0x39"
      ? `${retryProbe}${UNSUPPORTED_REFUSAL}`
      : NOT_AVAILABLE_REFUSAL;
  }

  /** detectAndInitialize(true, "legacy_cmd_retry"): the chip answers again with an id the firmware does not know. */
  private probeAgain(): string {
    this.spectrometer = "UnknownAt0x39";
    return `${RETRY_PROBE_DEBUG_LINE}\r\n`;
  }

  /** `gain * (atime + 1) * (astep + 1) * 2.78e-6`, in the firmware's float arithmetic. */
  private basicCountDivisor(): number {
    return f32(f32(f32(GAIN * (ATIME + 1)) * (ASTEP + 1)) * f32(2.78e-6));
  }

  private basicCounts(): number[] {
    const divisor = this.basicCountDivisor();
    return this.sensor.rawCounts(divisor).map((raw) => f32(raw / divisor));
  }

  private parRawOf(basicCounts: number[]): number {
    return basicCounts.reduce(
      (sum, basic, index) => f32(sum + f32(basic * (this.parCoefficients[index] ?? 0))),
      0,
    );
  }

  private parRaw(): number {
    return this.parRawOf(this.basicCounts());
  }

  private calibrated(parRaw: number): number {
    return f32(f32(parRaw * this.slope) + this.intercept);
  }

  private par(): number {
    return this.calibrated(this.parRaw());
  }

  private spec(): string {
    const basic = this.basicCounts();
    const channels = basic.map((count) => arduinoFloat(count, 4)).join(",");
    return `${MODEL},${channels},PAR,${arduinoFloat(this.calibrated(this.parRawOf(basic)))}`;
  }

  private specRaw(): string {
    return `${MODEL},${this.sensor.rawCounts(this.basicCountDivisor()).join(",")}`;
  }

  private status(): string {
    if (this.spectrometer !== MODEL) {
      return `model=${this.spectrometer},available=0`;
    }
    return `model=${MODEL},available=1,atime=${ATIME},astep=${ASTEP},gain=${GAIN_REGISTER}`;
  }

  /** Stores the full float and echoes it at the two decimals `Serial.print(float)` prints. */
  private writeScalar(cmd: string, store: (value: number) => void): string {
    const comma = cmd.indexOf(",");
    const arg = comma > 0 ? cmd.slice(comma + 1) : "";
    if (comma <= 0 || arg === "") {
      return "error:missing_args";
    }

    const value = f32(atof(arg));
    store(value);
    return arduinoFloat(value);
  }

  private setName(cmd: string): string {
    const comma = cmd.indexOf(",");
    if (comma <= 0) {
      return "error:missing_args";
    }

    this.name = cmd.slice(comma + 1).slice(0, NAME_MAX_CHARS);
    return this.name;
  }

  /** The firmware answers this one in JSON even in LINE mode. */
  private setSpecCoeff(cmd: string): string {
    const firstComma = cmd.indexOf(",");
    const remaining = firstComma > 0 ? cmd.slice(firstComma + 1) : "";
    const secondComma = remaining.indexOf(",");
    if (firstComma <= 0 || secondComma <= 0) {
      return "error:missing_args";
    }

    const channel = atoi(remaining);
    if (channel < 0 || channel >= STORED_CHANNELS) {
      return '{"spectrometer_coeff":{"error":"channel_out_of_range"}}';
    }

    const value = f32(atof(remaining.slice(secondComma + 1)));
    this.parCoefficients[channel] = value;
    return `{"spectrometer_coeff":{"channel":${channel},"value":${arduinoFloat(value, 6)}}}`;
  }

  private getSpecCoeff(cmd: string): string {
    const comma = cmd.indexOf(",");
    if (comma <= 0) {
      return this.parCoefficients.map((value) => arduinoFloat(value, 6)).join(",");
    }

    const channel = atoi(cmd.slice(comma + 1));
    if (channel < 0 || channel >= STORED_CHANNELS) {
      return '{"spectrometer_coeff":{"error":"channel_out_of_range"}}';
    }
    const value = this.parCoefficients[channel] ?? 0;
    return `{"spectrometer_coeff":{"channel":${channel},"value":${arduinoFloat(value, 6)}}}`;
  }
}
