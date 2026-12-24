// Follows the Ambit firmware at 18ebf07 (tag v1.4.0): the text console in src/do_command.h and
// its router in src/ambit-1.ino, PAR in src/src/as7341/spec_meas.cpp, the stored values and boot
// dump in src/nvs1.cpp, src/nvs1.h and src/calibration_math.h, binary cmd 35 in src/run_esp.cpp,
// array runs in src/PAM.cpp, src/trace_v3.h and src/data_utils.cpp, and INFO in
// src/frontend_json.cpp.
//
// Its port is the CH9102 bridge the repo's src/uploader.py looks for. A unit says nothing until
// written to, or with `startsOnOpen` starts each time its port opens, as the bench unit does that
// the firmware's notes record (plans/DETERMINISTIC_ADPD.md:348-349).
import type { BenchModel, SpectralSensor } from "./bench-model.ts";
import { arduinoFloat } from "./minipar-console.ts";
import type { ReplySegment, SimulatedUnit } from "./serial-bench.ts";
import type { PortIds } from "./serial-stand-in.ts";

const CH9102: PortIds = { usbVendorId: 0x1a86, usbProductId: 0x55d4 };

/** tools/version.py injects the release tag, so a CI build of v1.4.0 reports this. */
const FIRMWARE_VERSION = "1.4.0";
const DEFAULT_NAME = "AmbitV003";

/** SPEC_WEIGHT per channel in wavelength order (F1..F8, NIR, Clear), and PAR_OFFSET. */
const SPEC_WEIGHT = [12, 10, 11, 10, 10, 9, 7, 4, 1, 1];
const PAR_OFFSET = 4;
const NIR = 8;

/** The exposure every spectral read programs: the chip's full scale, and 2.78 us per step. */
const SPEC_ATIME = 99;
const SPEC_ASTEP = 499;
const SPEC_FULL_SCALE = (SPEC_ATIME + 1) * (SPEC_ASTEP + 1);
const EXPOSURE_MS = SPEC_FULL_SCALE * 2.78e-3;
/** get_PAR takes one exposure per SMUX bank. */
const READING_MS = 2 * EXPOSURE_MS;

/** Four 64-point blocks at 100 Hz, as fluor_offset() in PAM.cpp measures them. */
const BASELINE_MS = (4 * 64 * 1000) / 100;
const BOOT_DELAY_MS = 250;
/** From the BOOT line to the stored values: a bench unit on 1.4.0 answers about 0.9 s after a reset. */
const SENSOR_SETUP_MS = 620;

/** ARR_TRIG_LOST_TRIGGER in PAM.h, and fluor_offset()'s FLUOR_OFFSET_TIMEOUT. */
const ARR_TRIG_LOST_TRIGGER = -4;
const FLUOR_OFFSET_TIMEOUT = -4;

/** The calibration_math.h bounds, compared in float as the firmware does. */
const SPEC_COEFFICIENT_MIN = Math.fround(0.05);
const SPEC_COEFFICIENT_MAX = 100;
const ACTINIC_COEFFICIENT_MIN = Math.fround(0.01);
const ACTINIC_COEFFICIENT_MAX = 1;
const ADPD_CHANNELS = 6;
const MAX_ADPD_BASELINE = 0xff_ffff;
const MAX_S630_BASELINE = 400;
const PAR_SLOPE_MAX = 100;
const PAR_INTERCEPT_ABS_MAX = 500;

/**
 * What a failed tier-3 save names after "save failed: ": esp_err_to_name() of an NVS with no room
 * for the write, one of the errors save_calibration_blob() passes on.
 */
const NVS_SAVE_FAILURE = "ESP_ERR_NVS_NOT_ENOUGH_SPACE";

/** The spectral calibration nvs1.h compiles in, F1..F8, NIR, Clear, until NVS holds another. */
const FACTORY_SPECTRAL_CALIBRATION: AmbitSpectralCalibration = {
  specOffset: [
    0.00196979, 0.00724927, 0.00319381, 0.001314659, 0.001468153, 0.001858105, 0.001762778,
    0.00521704, 0.001, 0.003,
  ],
  specSens: [
    34.950663, 65.289484, 72.697997, 63.273264, 56.73711, 52.95866, 48.706781, 42.67167, 5.781618,
    31.565986,
  ],
  parWeight: [
    40.8063026, 42.1780116, 69.8493647, 85.8748691, 61.8955888, 43.742399, 51.5713801, 14.7054614,
    -27.2526003, 19.3083196,
  ],
  parSlope: 1,
  parIntercept: 0,
};

/** The binary frontend's framing in run_esp.cpp: a header byte, then eight command bytes. */
const ESP_CMD_HEADER = 0xa0;
const ESP_CMD_BYTES = 8;
const ESP_CMD_DONE = 0xa1;
const ESP_CMD_END = 0xf0;
const GET_SPEC_RAW = 35;

/** cmd 35's payload, naturally aligned and little-endian, at the offsets run_esp.cpp copies to. */
const SPEC_RAW_PAYLOAD_BYTES = 80;
const SPEC_RAW_FORMAT = 1;
const SPEC_RAW_OFFSET = {
  format: 0,
  atime: 1,
  gainLow: 2,
  gainHigh: 3,
  astep: 4,
  flags: 6,
  satMask: 8,
  clipMask: 10,
  raw: 12,
  chan: 32,
  par: 72,
  parTier2: 76,
};
/** get_PAR_raw() reads both SMUX banks at AS7341_GAIN_2X, an ordinal: n means 0.5 * 2^n. */
const GAIN_2X_ORDINAL = 2;
/** cmd 35's flags word: conditions in the low byte, calibration in the high. */
const FLAG_FULL_SCALE = 1 << 0;
const FLAG_CLIPPED = 1 << 1;
const FLAG_TIER_THREE_STORED = 1 << 9;

/** `char choose[50]` and the 25-byte argument buffers each keep one byte for the terminator. */
const TOKEN_MAX_CHARS = 49;
const ARG_MAX_CHARS = 24;
/** set_name reads into `char s[16]` at a max_length of 15, which ends the string on the 15th. */
const NAME_MAX_CHARS = 15;

/** PAM.h's codes and limits for an array run printed to the console. */
const ARR_TRIG_BAD_LINE = -2;
const ARR_TRIG_PLOT_RATE = -7;
const ARR_TRIG_RATE_LIMIT = -8;
const TRIG_PLOT_MAX_HZ = 50;
const TRIG_MAX_HZ = 2000;
/** MAX_DATACLASS_SIZE - 1: the most points one channel's buffer holds over a run. */
const MAX_SERIES_POINTS = 1999;
const ARRAY_LINE_VALUES = 8;
const MAX_ARRAY_LINES = 16;
/** Sun and leaf average every eight pulses under this subsampling. */
const SUBSAMPLE_EVERY_8 = 2;

/** adpd_current_config_t's defaults: set_currents keeps its values in RAM, so a reboot restores these. */
const DEFAULT_PULSE_CURRENTS = [110, 40, 20];
/** The ADPD channels in the order baseline prints them and NVS keeps their offsets. */
const S630 = 0;
const R630 = 1;
const SUN = 2;
const LEAF = 3;
const S730 = 4;
const R730 = 5;
/** effective_adpd_offset(): until a baseline is stored, sun and leaf keep the older units' 65000. */
const LEGACY_AMBIENT_OFFSET = 65_000;
/**
 * Placeholder: sun-vis photodiode counts per count of the spectral chip's Clear channel, which
 * sees the same broadband light. The bench does not model the ADPD's optics.
 */
const SUN_VIS_PER_CLEAR_COUNT = 100;
const CLEAR = 9;
/**
 * Before the first edge: the 5 ms arm settle, then the dark warm-up (kTrigWarmupDark), which
 * re-arms dark, fires three sequences of about 410 us each and re-arms lit, each re-arm another
 * 5 ms settle.
 */
const FIRST_EDGE_MS = 3 * 5 + 3 * 0.41;
/** run_arr_trigger() lights the LED only above this level and drives it off at or below it. */
const LED_OFF_MAX_LEVEL = 3;
/** run_arr_trigger()'s guards on reading env again during a line. */
const ENV_RESAMPLE_MIN_PERIOD_MS = 20;
const ENV_RESAMPLE_MAX_ACTINIC = 50;
const ENV_RESAMPLE_EVERY_MS = 2000;
const ENV_RESAMPLE_MIN_PULSES_LEFT = 10;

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

type ResetReason = "restart" | "power-on";

/** The ROM gives the program counter it was reset from for esp_restart() alone. */
const RESET_LINES: Record<ResetReason, string[]> = {
  restart: ["rst:0x3 (RTC_SW_SYS_RST),boot:0xc (SPI_FAST_FLASH_BOOT)", "Saved PC:0x40380000"],
  "power-on": ["rst:0x1 (POWERON),boot:0xc (SPI_FAST_FLASH_BOOT)"],
};

/**
 * What the ESP32-C3's ROM prints over a UART bridge after a reset, before the firmware runs. The
 * reset reasons are the ones the firmware's bench notes record. The ROM is not in the firmware
 * repo, so the addresses, load lengths and line endings are placeholders.
 */
const romLog = (reason: ResetReason): string =>
  [
    "ESP-ROM:esp32c3-api1-20210207",
    "Build:Feb  7 2021",
    ...RESET_LINES[reason],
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

/** as7341_gain_multiplier() and spec_tint_ms() in float, the divisor cmd 35 normalises by. */
const GAIN_MULTIPLIER = f32(0.5 * 2 ** GAIN_2X_ORDINAL);
const TINT_MS = f32(f32(SPEC_FULL_SCALE) * f32(2.78e-3));

/** The spectral and PAR calibration cmd 35 computes with, in the order `get_spec_cal` prints it. */
export interface AmbitSpectralCalibration {
  /** Ten values each, F1..F8, NIR, Clear. */
  specOffset: readonly number[];
  specSens: readonly number[];
  parWeight: readonly number[];
  /** Tier 3: par = parSlope * par_tier2 + parIntercept. */
  parSlope: number;
  parIntercept: number;
}

/** What a simulated Ambit truly is, which its factory calibration has to recover. */
export interface AmbitTruth {
  /** The eFuse MAC in the uppercase colon form INFO and the traces report, byte zero first. */
  mac: string;
  /** Reference PAR = parGain * the PAR `get_par` reads, the value `set_spec` stores. */
  parGain: number;
  /** The six ADPD dark counts `baseline` measures, S630 first. */
  darkBaseline: readonly number[];
  /**
   * The spectral calibration NVS holds when the unit is plugged in, tier 3 included, so cmd 35
   * reports it swept. Without one the unit is factory-fresh: it holds what nvs1.h compiles in
   * and has never been swept.
   */
  spectralCalibration?: AmbitSpectralCalibration;
}

/** A tier-3 value, named as the firmware's answers to its setter name it. */
export type TierThreeSetting = "PAR slope" | "PAR intercept";

/** A measurement that can fail, named as the console names its command. */
export type AmbitMeasurement = "arrun1" | "arrun2" | "baseline";

export interface AmbitConsoleOptions {
  /** Whether opening its port resets the unit. What is written while it starts is lost. */
  startsOnOpen?: boolean;
  /** How many of the next runs of each measurement fail, each with the line the firmware prints. */
  failingRuns?: Partial<Record<AmbitMeasurement, number>>;
  /**
   * How many of the next saves of each tier-3 value fail, as an NVS with no room fails them: the
   * unit keeps what it held and says why.
   */
  failingSaves?: Partial<Record<TierThreeSetting, number>>;
}

interface Verb {
  run: () => ReplySegment[];
}

const now = (text: string): ReplySegment[] => [{ afterMs: 0, text }];

/** The whole of a token strtod reads as one decimal number, with blanks either side. */
const C_DECIMAL = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/;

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
  const isNumber = C_DECIMAL.test(text);
  if (!isNumber) return null;

  const parsed = Number(text.trim());
  const isCount =
    Number.isFinite(parsed) &&
    parsed >= 0 &&
    parsed <= MAX_ADPD_BASELINE &&
    Math.floor(parsed) === parsed;
  return isCount ? parsed : null;
}

/** One line of an array run, as decode_segment() and arr_line_parse_type1() read its eight bytes. */
interface ArrayLine {
  type: number;
  farRed: number;
  pulses: number;
  rateHz: number;
  actinic: number;
  subsampling: number;
}

function decodeArrayLine(values: readonly number[]): ArrayLine {
  const [type, farRed, pulsesHigh, pulsesLow, rateHigh, rateLow, actinic, subsampling] = values;
  return {
    type,
    farRed,
    pulses: (pulsesHigh << 8) | pulsesLow,
    rateHz: (rateHigh << 8) | rateLow,
    actinic,
    subsampling,
  };
}

/** A line's edge period: period_us, whole microseconds. */
const linePeriodMs = ({ rateHz }: ArrayLine): number => Math.trunc(1_000_000 / rateHz) / 1000;

/**
 * Whether the line reads env again: its whole-millisecond period is over 20 ms and actinic is
 * under 50, and a pulse with more than ten after it lands over 2 s after the run's first env.
 */
function resamplesEnv(line: ArrayLine): boolean {
  const isSlowAndDim =
    Math.trunc(1000 / line.rateHz) > ENV_RESAMPLE_MIN_PERIOD_MS &&
    line.actinic < ENV_RESAMPLE_MAX_ACTINIC;
  const lastCheckedPulse = line.pulses - ENV_RESAMPLE_MIN_PULSES_LEFT - 1;
  const lastCheckMs = FIRST_EDGE_MS + (lastCheckedPulse - 1) * linePeriodMs(line);
  return isSlowAndDim && lastCheckMs > ENV_RESAMPLE_EVERY_MS;
}

/** How many sun and leaf points a line stores: none, one per pulse, or one per eight. */
function optionalPointCount({ pulses, subsampling }: ArrayLine): number {
  if (subsampling === 0) return 0;
  return subsampling === SUBSAMPLE_EVERY_8 ? Math.floor(pulses / 8) : pulses;
}

/** validate_trigger_protocol() for a text sink other than PLOTTING: the refusal code, or null. */
function arrayRunRefusal(lines: readonly ArrayLine[]): number | null {
  const active = lines.filter(({ type }) => type !== 0);
  const isMalformed = active.some(
    ({ type, pulses, rateHz, subsampling }) =>
      (type !== 1 && type !== 2) || pulses === 0 || rateHz === 0 || subsampling > SUBSAMPLE_EVERY_8,
  );
  if (isMalformed) return ARR_TRIG_BAD_LINE;

  const total = (count: (line: ArrayLine) => number) =>
    active.reduce((sum, line) => sum + count(line), 0);
  const main = total(({ pulses }) => pulses);
  const ambient = total(optionalPointCount);
  const reflection = total((line) => (line.type === 1 ? optionalPointCount(line) : 0));
  const fitsBuffers =
    main > 0 &&
    main <= MAX_SERIES_POINTS &&
    ambient <= MAX_SERIES_POINTS &&
    reflection <= MAX_SERIES_POINTS;
  if (!fitsBuffers) return ARR_TRIG_BAD_LINE;

  const isTooFast = active.some(({ rateHz }) => rateHz > TRIG_MAX_HZ);
  return isTooFast ? ARR_TRIG_RATE_LIMIT : null;
}

/** The every-8 accumulator: each complete group of eight, summed and divided as integers. */
function everyEighthMean(points: readonly number[]): number[] {
  return Array.from({ length: Math.floor(points.length / 8) }, (_, group) =>
    Math.floor(points.slice(group * 8, group * 8 + 8).reduce((sum, point) => sum + point, 0) / 8),
  );
}

/** parse_calibration_float(): the whole token as one finite number, then narrowed to float. */
function parseCalibrationFloat(token: string): number | null {
  const parsed = C_DECIMAL.test(token) ? Number(token.trim()) : Number.NaN;
  return Number.isFinite(parsed) ? f32(parsed) : null;
}

/** Where each tier-3 setter stores its value, and valid_par_slope() and valid_par_intercept(). */
const TIER_THREE: Record<
  TierThreeSetting,
  { field: "parSlope" | "parIntercept"; isValid: (value: number) => boolean }
> = {
  "PAR slope": {
    field: "parSlope",
    isValid: (value) => Number.isFinite(value) && value > 0 && value <= PAR_SLOPE_MAX,
  },
  "PAR intercept": {
    field: "parIntercept",
    isValid: (value) => Number.isFinite(value) && Math.abs(value) <= PAR_INTERCEPT_ABS_MAX,
  },
};

const G_PRECISION = 9;

/**
 * `%.9g` of a float promoted to double: nine significant digits with an exact tie rounded to
 * even, as newlib's dtoa rounds, trailing zeros dropped, and an exponent below 1e-4 or from 1e9.
 */
function printfG9(value: number): string {
  if (value === 0) return Object.is(value, -0) ? "-0" : "0";

  // A float can tie at nine digits only from 1e-5 up, where a hundred digits hold it exactly.
  const [mantissa, exponentText] = Math.abs(value).toExponential(99).split("e");
  const exact = mantissa.replace(".", "");
  const kept = exact.slice(0, G_PRECISION);
  const dropped = exact.slice(G_PRECISION);
  const isTie = /^50*$/.test(dropped);
  const isKeptOdd = Number(kept.charAt(G_PRECISION - 1)) % 2 === 1;
  const roundsUp = isTie ? isKeptOdd : dropped.charAt(0) >= "5";

  const rounded = roundsUp ? String(Number(kept) + 1) : kept;
  const hasCarried = rounded.length > G_PRECISION;
  const digits = rounded.slice(0, G_PRECISION);
  const exponent = Number(exponentText) + (hasCarried ? 1 : 0);
  const sign = value < 0 ? "-" : "";

  const usesExponent = exponent < -4 || exponent >= G_PRECISION;
  if (usesExponent) {
    const fraction = digits.slice(1).replace(/0+$/, "");
    const significand = fraction === "" ? digits.charAt(0) : `${digits.charAt(0)}.${fraction}`;
    const power = String(Math.abs(exponent)).padStart(2, "0");
    return `${sign}${significand}e${exponent < 0 ? "-" : "+"}${power}`;
  }

  const integerDigits = exponent + 1;
  const padded = integerDigits > 0 ? digits : `${"0".repeat(1 - integerDigits)}${digits}`;
  const pointAt = Math.max(integerDigits, 1);
  const fraction = padded.slice(pointAt).replace(/0+$/, "");
  return `${sign}${padded.slice(0, pointAt)}${fraction === "" ? "" : `.${fraction}`}`;
}

/** An Ambit's USB console, reading its light through a spectral chip on the bench. */
export class AmbitConsole implements SimulatedUnit {
  readonly portIds = CH9102;
  private rx = "";
  private listensFrom = 0;
  private readonly sensor: SpectralSensor;
  /** The name the unit booted with, which everything that prints a name prints. */
  private name = DEFAULT_NAME;
  /** NVS's name key: set_name writes only here, and a boot loads it. */
  private storedName = DEFAULT_NAME;
  private specCoefficient = f32(1);
  private actinicCoefficient = f32(0.1);
  private baseline: number[] = Array.from({ length: ADPD_CHANNELS }, () => 0);
  /** Whether NVS holds the six baseline keys, which turns off the sun and leaf 65000. */
  private hasStoredBaseline = false;
  private pulseCurrents = [...DEFAULT_PULSE_CURRENTS];
  /** When esp_timer started counting: the console's creation, then each reboot. */
  private bootedAt = Date.now();
  private ledLevel = 0;
  private readonly spectral: AmbitSpectralCalibration;
  /** Key presence in NVS, not a comparison with the defaults: a fitted slope of 1 is legitimate. */
  private isTierThreeStored: boolean;
  private readonly startsOnOpen: boolean;
  private readonly failingSaves: Partial<Record<TierThreeSetting, number>>;
  private readonly failingRuns: Partial<Record<AmbitMeasurement, number>>;

  private readonly verbs = new Map<string, Verb>([
    ["hello", { run: () => now(`NEW ${this.name} Ready FW:${FIRMWARE_VERSION}\r\n`) }],
    ["get_par", { run: () => this.readPar(1) }],
    ["PAR", { run: () => this.readPar(this.specCoefficient) }],
    ["baseline", { run: () => this.measureBaseline() }],
    ["set_baseline", { run: () => this.setBaseline() }],
    ["arrun1", { run: () => this.arrun1() }],
    ["arrun2", { run: () => this.arrun2() }],
    ["set_currents", { run: () => this.setCurrents() }],
    ["set_spec", { run: () => this.setSpec() }],
    ["set_act", { run: () => this.setActinic() }],
    ["get_spec_cal", { run: () => this.printSpectralCalibration() }],
    ["set_par_slope", { run: () => this.saveTierThree("PAR slope") }],
    ["set_par_icept", { run: () => this.saveTierThree("PAR intercept") }],
    ["set_name", { run: () => this.setName() }],
    ["reboot", { run: () => this.reboot() }],
  ]);

  /**
   * The unit holds the firmware's defaults until something writes it, apart from the spectral
   * calibration its truth may name.
   */
  constructor(
    readonly id: string,
    bench: BenchModel,
    private readonly truth: AmbitTruth,
    options: AmbitConsoleOptions = {},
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

    const held = truth.spectralCalibration ?? FACTORY_SPECTRAL_CALIBRATION;
    this.spectral = {
      specOffset: held.specOffset.map((value) => f32(value)),
      specSens: held.specSens.map((value) => f32(value)),
      parWeight: held.parWeight.map((value) => f32(value)),
      parSlope: f32(held.parSlope),
      parIntercept: f32(held.parIntercept),
    };
    this.isTierThreeStored = truth.spectralCalibration !== undefined;
    this.startsOnOpen = options.startsOnOpen ?? false;
    this.failingSaves = { ...options.failingSaves };
    this.failingRuns = { ...options.failingRuns };
  }

  /** What the unit holds now, at the float precision it stores. */
  get stored() {
    return {
      specCoefficient: this.specCoefficient,
      actinicCoefficient: this.actinicCoefficient,
      baseline: [...this.baseline],
      ledLevel: this.ledLevel,
      spectralCalibration: { ...this.spectral },
    };
  }

  open(): ReplySegment[] {
    if (!this.startsOnOpen) return [];

    this.rx = "";
    this.listensFrom = Date.now() + ROM_LOG_MS + BOOT_DELAY_MS + SENSOR_SETUP_MS;
    return this.start("power-on");
  }

  /**
   * The router reads one command at a time from whatever has arrived. A verb's arguments are
   * read past the line's end until a comma or a 10 ms pause, and a write arrives whole, so an
   * argument ends with the write; a command word still waiting for its terminator waits on.
   */
  receive(text: string): ReplySegment[] {
    if (Date.now() < this.listensFrom) return [];

    this.rx += text;
    const output: ReplySegment[] = [];

    for (;;) {
      const first = this.rx.charAt(0);
      if (first === "") break;

      if (first.charCodeAt(0) === ESP_CMD_HEADER) {
        const command = this.takeEspCommand();
        if (command === null) break;
        output.push(...this.doEspCommand(command));
        continue;
      }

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

  /** do_esp_cmd(): the header, then Serial.readBytes() of the eight command bytes it waits for. */
  private takeEspCommand(): string | null {
    const frameLength = 1 + ESP_CMD_BYTES;
    if (this.rx.length < frameLength) return null;

    const command = this.rx.slice(1, frameLength);
    this.rx = this.rx.slice(frameLength);
    return command;
  }

  private doEspCommand(command: string): ReplySegment[] {
    const opcode = command.charCodeAt(0);
    if (opcode !== GET_SPEC_RAW) {
      throw new Error(`The simulated Ambit does not answer binary command ${String(opcode)} yet`);
    }
    return this.readSpecRaw();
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

  /** dual_exposure() at AS7341_GAIN_2X: the bench light in whole counts, F1..F8, NIR, Clear. */
  private expose(): number[] {
    return this.sensor
      .rawCounts(1)
      .map((count) => Math.min(SPEC_FULL_SCALE, count))
      .slice(0, SPEC_WEIGHT.length);
  }

  /** get_PAR(): the weighted counts in a uint32, scaled through a float. */
  private readPar(multiplier: number): ReplySegment[] {
    const counts = this.expose();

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

  /**
   * cmd 35 over get_PAR_raw(): each channel normalised by gain and integration time, clipped at
   * its dark offset, then scaled into chan and weighted into par_tier2, all in float. The bench
   * models no analog front end and no failing bus, so the ASAT and fault bits stay clear, and
   * v1.4.0 never claims par_weight as an Ambit fleet fit.
   */
  private readSpecRaw(): ReplySegment[] {
    const raw = this.expose();
    const { specOffset, specSens, parWeight, parSlope, parIntercept } = this.spectral;
    const divisor = f32(GAIN_MULTIPLIER * TINT_MS);
    const payload = new DataView(new ArrayBuffer(SPEC_RAW_PAYLOAD_BYTES));
    let parTier2 = 0;
    let satMask = 0;
    let clipMask = 0;

    for (const [channel, count] of raw.entries()) {
      if (count >= SPEC_FULL_SCALE) satMask |= 1 << channel;

      const corrected = f32(f32(count / divisor) - specOffset[channel]);
      const isClipped = corrected < 0;
      if (isClipped) clipMask |= 1 << channel;
      const s = isClipped ? 0 : corrected;

      payload.setUint16(SPEC_RAW_OFFSET.raw + 2 * channel, count, true);
      payload.setFloat32(SPEC_RAW_OFFSET.chan + 4 * channel, f32(s * specSens[channel]), true);
      parTier2 = f32(parTier2 + f32(parWeight[channel] * s));
    }

    const par = f32(f32(parSlope * parTier2) + parIntercept);
    const flags =
      (satMask === 0 ? 0 : FLAG_FULL_SCALE) |
      (clipMask === 0 ? 0 : FLAG_CLIPPED) |
      (this.isTierThreeStored ? FLAG_TIER_THREE_STORED : 0);

    payload.setUint8(SPEC_RAW_OFFSET.format, SPEC_RAW_FORMAT);
    payload.setUint8(SPEC_RAW_OFFSET.atime, SPEC_ATIME);
    payload.setUint8(SPEC_RAW_OFFSET.gainLow, GAIN_2X_ORDINAL);
    payload.setUint8(SPEC_RAW_OFFSET.gainHigh, GAIN_2X_ORDINAL);
    payload.setUint16(SPEC_RAW_OFFSET.astep, SPEC_ASTEP, true);
    payload.setUint16(SPEC_RAW_OFFSET.flags, flags, true);
    payload.setUint16(SPEC_RAW_OFFSET.satMask, satMask, true);
    payload.setUint16(SPEC_RAW_OFFSET.clipMask, clipMask, true);
    payload.setFloat32(SPEC_RAW_OFFSET.par, par, true);
    payload.setFloat32(SPEC_RAW_OFFSET.parTier2, parTier2, true);

    const frame = String.fromCharCode(ESP_CMD_DONE, ...new Uint8Array(payload.buffer), ESP_CMD_END);
    return [{ afterMs: READING_MS, text: frame }];
  }

  /** Whether this run is one of those told to fail, counting it off. */
  private takesFailure(measurement: AmbitMeasurement): boolean {
    const failuresLeft = this.failingRuns[measurement] ?? 0;
    this.failingRuns[measurement] = Math.max(0, failuresLeft - 1);
    return failuresLeft > 0;
  }

  private measureBaseline(): ReplySegment[] {
    const shouldSave = (this.takeLong() & 0xff) === 1;
    if (this.takesFailure("baseline")) {
      const failure = `Baseline acquisition failed: ${FLUOR_OFFSET_TIMEOUT}\n`;
      return [{ afterMs: BASELINE_MS, text: failure }];
    }

    const counts = this.truth.darkBaseline;
    const vector = `${counts.join(",")}\n`;

    if (!shouldSave) {
      return [{ afterMs: BASELINE_MS, text: vector }];
    }

    const isTooHigh = (counts[0] ?? 0) > MAX_S630_BASELINE;
    if (!isTooHigh) {
      this.baseline = [...counts];
      this.hasStoredBaseline = true;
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
    this.hasStoredBaseline = true;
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
   * Stores whatever it reads up to a comma or a line break, refusing nothing and saying nothing.
   * The unit keeps printing the name it booted with until it boots again.
   */
  private setName(): ReplySegment[] {
    this.storedName = this.takeArg(",\n\r", NAME_MAX_CHARS);
    return [];
  }

  /** The three vectors, then the tier-3 pair, each line ended by a bare line feed. */
  private printSpectralCalibration(): ReplySegment[] {
    const { specOffset, specSens, parWeight, parSlope, parIntercept } = this.spectral;
    const vector = (values: readonly number[]) => values.map((value) => printfG9(value)).join(",");

    return now(
      [
        `spec_offset:${vector(specOffset)}`,
        `spec_sens:${vector(specSens)}`,
        `par_weight:${vector(parWeight)}`,
        `par_slope:${printfG9(parSlope)}`,
        `par_intercept:${printfG9(parIntercept)}`,
      ]
        .map((line) => `${line}\n`)
        .join(""),
    );
  }

  /**
   * A refusal prints a line, a save answers through report_spec_save(). The held value and NVS
   * move together and only on a verified save, so what is written outlives a reboot.
   */
  private saveTierThree(setting: TierThreeSetting): ReplySegment[] {
    const { field, isValid } = TIER_THREE[setting];
    const value = parseCalibrationFloat(this.takeArg());
    if (value === null || !isValid(value)) {
      return now(`${setting} rejected\r\n`);
    }

    const failuresLeft = this.failingSaves[setting] ?? 0;
    if (failuresLeft > 0) {
      this.failingSaves[setting] = failuresLeft - 1;
      return now(`${setting} save failed: ${NVS_SAVE_FAILURE}\n`);
    }

    this.spectral[field] = value;
    this.isTierThreeStored = true;
    return now(`${setting} saved and verified\n`);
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
    this.ledLevel = persist !== 0 && isLit ? actinic : 0;
    if (this.takesFailure("arrun1")) {
      const failure = `ERROR arrun1 ${ARR_TRIG_LOST_TRIGGER}\nDone\r\n`;
      return [{ afterMs: FIRST_EDGE_MS, text: failure }];
    }

    // No leaf sits on the bench, so the reference is zero and the firmware plots S:0, R:1.
    const sample = `T:${LEAF_TEMPERATURE_C.toFixed(3)},F:0.0000,S:0,R:1,Sun:0,L:0\n`;
    const periodMs = 1000 / rateHz;
    const plotted = Array.from({ length: pulses }, (_, pulse) => ({
      afterMs: pulse === 0 ? FIRST_EDGE_MS : periodMs,
      text: sample,
    }));
    return [...plotted, { afterMs: 0, text: "Done\r\n" }];
  }

  /**
   * console_arrunt() in the COMPUTER sink: the run, then each buffer it filled as a
   * `Data:<tag>,Length:<n>` line, then "Data sent". Answered for one line with the pulse LEDs
   * off that does not read env again mid-run, the shape a sweep reads the ambient light with. No
   * leaf sits on the bench, so every channel but sun-vis reads its dark count, and sun-vis reads
   * the bench light.
   */
  private arrun2(): ReplySegment[] {
    const lineCount = this.takeLong();
    const persist = this.takeLong() & 0xff;
    if (lineCount < 1 || lineCount > MAX_ARRAY_LINES) {
      return now(`ERROR arrun2 ${String(ARR_TRIG_BAD_LINE)}\n`);
    }

    const values = Array.from(
      { length: lineCount * ARRAY_LINE_VALUES },
      () => this.takeLong() & 0xff,
    );
    const lines = Array.from({ length: lineCount }, (_, index) =>
      decodeArrayLine(values.slice(index * ARRAY_LINE_VALUES, (index + 1) * ARRAY_LINE_VALUES)),
    );
    const refusal = arrayRunRefusal(lines);
    if (refusal !== null) {
      return now(`ERROR arrun2 ${String(refusal)}\n`);
    }

    const active = lines.filter(({ type }) => type !== 0);
    const [line] = active;
    const arePulseLedsOff = this.pulseCurrents.every((current) => current === 0);
    const isSimulated =
      active.length === 1 && line.farRed === 0 && arePulseLedsOff && !resamplesEnv(line);
    if (!isSimulated) {
      throw new Error(
        `The simulated Ambit does not run the array ${values.join(",")} at pulse currents ${this.pulseCurrents.join(",")} yet`,
      );
    }

    const isLit = line.actinic > LED_OFF_MAX_LEVEL;
    this.ledLevel = persist !== 0 && isLit ? line.actinic : 0;
    if (this.takesFailure("arrun2")) {
      return [{ afterMs: FIRST_EDGE_MS, text: `ERROR arrun2 ${ARR_TRIG_LOST_TRIGGER}\n` }];
    }

    const samples = Array.from({ length: line.pulses }, () => this.adpdSample());
    const series = (channel: number) => samples.map((sample) => sample[channel]);
    const optional = (channel: number) =>
      line.subsampling === SUBSAMPLE_EVERY_8 ? everyEighthMean(series(channel)) : series(channel);
    const hasAmbient = optionalPointCount(line) > 0;
    const hasReflection = hasAmbient && line.type === 1;

    const runMs = FIRST_EDGE_MS + (line.pulses - 1) * linePeriodMs(line);
    const startUs = Math.round((Date.now() - this.bootedAt) * 1000);

    const buffers = [
      { tag: "env", points: [Math.round(LEAF_TEMPERATURE_C * 100)] },
      { tag: "s_630", points: series(S630) },
      { tag: "r_630", points: series(R630) },
    ];
    if (hasAmbient) {
      buffers.push({ tag: "sun", points: optional(SUN) }, { tag: "leaf", points: optional(LEAF) });
    }
    if (hasReflection) {
      buffers.push(
        { tag: "s_730", points: optional(S730) },
        { tag: "r_730", points: optional(R730) },
      );
    }
    buffers.push({ tag: "timing", points: [startUs, startUs + Math.round(runMs * 1000)] });

    // dataclass::send_serial() prints each uint32 with %d.
    const dump = buffers
      .map(({ tag, points }) => {
        const printed = points.map((point) => `${String(point | 0)},`).join("");
        return `Data:${tag},Length:${String(points.length)}\t${printed}\n`;
      })
      .join("");
    return [{ afterMs: runMs, text: `${dump}Data sent\r\n` }];
  }

  /** core_set_currents() refuses nothing: three bytes, held in RAM until a reboot. */
  private setCurrents(): ReplySegment[] {
    this.pulseCurrents = Array.from({ length: 3 }, () => this.takeLong() & 0xff);
    return now(`Currents set to ${this.pulseCurrents.join(", ")}\n`);
  }

  /** One readout with the pulse LEDs dark, each channel past its offset (apply_adpd_calibration()). */
  private adpdSample(): number[] {
    const sunVis = Math.round(SUN_VIS_PER_CLEAR_COUNT * this.expose()[CLEAR]);

    return this.truth.darkBaseline.map((dark, channel) => {
      const raw = channel === SUN ? dark + sunVis : dark;
      return Math.max(0, raw - this.adpdOffset(channel));
    });
  }

  /** effective_adpd_offset(). */
  private adpdOffset(channel: number): number {
    const isLegacyAmbient =
      !this.hasStoredBaseline &&
      this.baseline[channel] === 0 &&
      (channel === SUN || channel === LEAF);
    return isLegacyAmbient ? LEGACY_AMBIENT_OFFSET : this.baseline[channel];
  }

  private reboot(): ReplySegment[] {
    return this.start("restart");
  }

  /** The ROM log, setup()'s BOOT line, then what load_info_from_nvs(true) reads back. */
  private start(reason: ResetReason): ReplySegment[] {
    this.ledLevel = 0;
    this.pulseCurrents = [...DEFAULT_PULSE_CURRENTS];
    this.bootedAt = Date.now();
    this.name = this.storedName;
    const macDigits = this.truth.mac.split(":").reverse().join("").toLowerCase();
    const channels = this.baseline.join("\t");
    const mlx = MLX_COEFFICIENTS.map((coefficient) => `${coefficient}\t`).join("");

    const dump = [
      `Metadata: lon:${printfFloat(1)}\tlat:${printfFloat(1)}\talt:${printfFloat(1)}\ttime:0\tacc:${printfFloat(1)}\tvacc:${printfFloat(1)}\tinfo1:New_Ambit\tx:${printfFloat(0)}\ty:${printfFloat(0)}\tz:${printfFloat(0)}\n`,
      `Calibration: Name:${this.name}\tActinic:${printfFloat(this.actinicCoefficient)}\tSpec:${printfFloat(this.specCoefficient)}\tEmit:${printfFloat(1)}\tSun:${printfFloat(1)}\tTemp_offset:${printfFloat(0)}\tTemp_slope:${printfFloat(1)}\n`,
      "Calibration: Act_50:5\tAct_100:4\tAct_150:3\tAct_200:2\tAct_250:1\n",
      `Calibration: ADPD: ${channels}\n`,
      `MLX: ${mlx}\n`,
      `FW: MAC:${macDigits}\tSize:${SKETCH_SIZE}\tDate:${FIRMWARE_DATE}\n`,
      `FW: ${FIRMWARE_VERSION}\n`,
    ].join("");

    return [
      { afterMs: ROM_LOG_MS, text: romLog(reason) },
      { afterMs: BOOT_DELAY_MS, text: `BOOT\r\n${BOOT_DELAY_MS * 1000}\r\n` },
      { afterMs: SENSOR_SETUP_MS, text: dump },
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
