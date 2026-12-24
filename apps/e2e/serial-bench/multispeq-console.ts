// Follows the MultispeQ firmware at ea1f8c5: the idle loop and command intake in src/loop.cpp,
// Serial_Input_Chars() in src/serial.cpp, the console commands in src/do_command_DMK.h and
// src/loop-switch-jz.h, and the identity in src/loop.cpp's get_set_device_info() with the
// build's values in src/defines.h. The memory print is print_calibrations() and the SPAD
// protocols are do_protocol(), perform_auto_blank() and perform_absorbance(), all in src/loop.cpp.
import type { ChlorophyllCards, LedPanel } from "./bench-model.ts";
import type { ReplySegment, SimulatedUnit } from "./serial-bench.ts";

const DEVICE_NAME = "MultispeQ";
const DEVICE_VERSION = "2";
/** Printed unquoted, so `device_firmware` is a JSON number. */
const DEVICE_FIRMWARE = "3.211";
const UPDATE_PROTOCOL = 1788;

/** DEVICE_CONFIGURATION for DEVICE_TYPE 2 and DEVICE_VERSION_NUMBER 2, key for key. */
const CONFIGURATION = {
  "Light 1": "530nm, green, main",
  "Light 2": "655nm red, main)",
  "Light 3": "590nm amber, main)",
  "Light 4": "448nm blue, main)",
  "Light 5": "950nm NIR, main)",
  "Light 6": "950nm NIR, clamp)",
  "Light 7": "655nm red, clamp",
  "Light 8": "850nm NIR, clamp",
  "Light 9": "730nm far red, clamp",
  "Light 10": "810nm NIR, clamp",
  "Detector 1": "700nm - 1150nm, main",
  "Detector 3": "400nm - 700nm, clamp",
  "Ambient Temperature, Humidity, Pressure": "thp",
  "Ambient Temperature, Humidity, Pressure 2": "thp2",
  "Contactless Temperature": "contactless_temp",
  Accelerometer: "compass_and_angle",
  Magnetometer: "compass_and_angle",
  "Hall Effect Sensor": "thickness",
  "PAR light sensor": "light_intensity",
};

/**
 * Placeholders for what print_settings() reads from the unit's EEPROM, which the bench does not
 * model: the blink and USB bits, the shutdown time, the seven calibration times and the update flag.
 */
const SETTINGS_PLACEHOLDER =
  '{"blink_status":1,"pilot_blink":1,"shutdown_time (s)":300,"usb_on":1,"post_update":' +
  `${UPDATE_PROTOCOL},"calTimes":[0,0,0,0,0,0,0,0],"updated":1}`;

/** `char choose[50]` read with a limit of 49: at 49 characters the last one is dropped. */
const COMMAND_MAX_CHARS = 49;
/** `char S[25]` read with a limit of 24, for each argument a command reads after its name. */
const ARGUMENT_MAX_CHARS = 24;
/** A command not ended by "+" ends once this long passes without a character other than CR or LF. */
const COMMAND_TIMEOUT_MS = 500;
/** NUM_CALIBRATIONS: the slots setCalTime stamps and the memory print lists, before a closing 0. */
const CALIBRATION_SLOTS = 7;

/**
 * What print_calibrations() prints of the EEPROM the bench does not model, in its order and
 * number formats: placeholders for a configured unit, as the build's compile time is unknown.
 */
const MEMORY_BEFORE_CAL_TIMES = `"firmware":${DEVICE_FIRMWARE},"compiled":["Sep  7 2026","10:00:00"],`;
const WRITTEN_BEFORE_SPAD =
  `"mag_address":14,"max_PAR":[${Array<number>(10).fill(2000).join(",")}],` +
  '"light_slope_all":[1.000],"light_slope_r":[0.000],"light_slope_g":[0.000],' +
  '"light_slope_b":[0.000],"light_yint":[0.000],"thickness_a":0.000,"thickness_b":0.000,' +
  '"thickness_c":0.000,"mag_orientation":0.0,"open_position":0.000,"closed_position":0.000,';
const WRITTEN_AFTER_SPAD =
  '"blink_mode":1,"pilot_blink":1,"status_blink":1,"shutdown_time (s)":300,"usb_on":1,' +
  `"pix_pin":14,"par_map":[${Array<string>(10).fill("[0,0,0,0,0,0,0]").join(",")}],` +
  '"detector_offsets":[0.0000,0.0000,0.0000,0.0000],"par_tweak":1.000';

/**
 * The same of an erased EEPROM, every bit set: rn() shows most floats as -1, the thickness and
 * magnet values are whole numbers, par_tweak is stored as 1 on the first print, and
 * detector_offsets print bare nan, which no JSON parser takes.
 */
const ERASED_BEFORE_SPAD =
  `"mag_address":255,"max_PAR":[${Array<number>(10).fill(0xffff).join(",")}],` +
  '"light_slope_all":[-1.000],"light_slope_r":[-1.000],"light_slope_g":[-1.000],' +
  '"light_slope_b":[-1.000],"light_yint":[-1.000],"thickness_a":-1.000,"thickness_b":-1.000,' +
  '"thickness_c":-1.000,"mag_orientation":255.0,"open_position":65535.000,"closed_position":65535.000,';
const ERASED_PAR_MAP_ROW = `[${Array<number>(7).fill(0xffff).join(",")}]`;
const ERASED_AFTER_SPAD =
  '"blink_mode":1,"pilot_blink":1,"status_blink":1,"shutdown_time (s)":4294967,"usb_on":1,' +
  `"pix_pin":14,"par_map":[${Array<string>(10).fill(ERASED_PAR_MAP_ROW).join(",")}],` +
  '"detector_offsets":[nan,nan,nan,nan],"par_tweak":1.000';

/** What the bench unit holds before a SPAD calibration, standing in for an earlier one. */
const SPAD_BEFORE_CALIBRATION = { scale: 70, offset: 0, yint: 0 };

/** The same of a unit nobody calibrated, for which the spad protocol prints a bare nan. */
const ERASED_SPAD: typeof SPAD_BEFORE_CALIBRATION = {
  scale: Number.NaN,
  offset: Number.NaN,
  yint: Number.NaN,
};

/** The setters that store one SPAD coefficient each, silently. */
const SPAD_SETTERS = new Map<string, keyof typeof SPAD_BEFORE_CALIBRATION>([
  ["set_spad_scale", "scale"],
  ["set_spad_offset", "offset"],
  ["set_spad_yint", "yint"],
]);

/** lambda_names for DEVICE_TYPE 2 and DEVICE_VERSION_NUMBER 2, by LED number from 1. */
const LAMBDA_NAMES = [530, 655, 590, 448, 950, 950, 655, 850, 730, 810];

/** The auto_blank indexes the spad key measures absorbance at: the red and NIR clamp LEDs. */
const SPAD_BLANK_INDEXES = [2, 6];
const RED_LED = 2;
const NIR_LED = 6;

/** perform_auto_blank() steps the LED up by this, then by FINE_STEP once past the target. */
const COARSE_STEP = 1.25;
const FINE_STEP = 1.07;
const MAX_STEPS = 60;
const MAX_DAC = 4095;
/** A blank read above this is taken again at nine tenths of the setting, up to ten times. */
const BLANK_CEILING = 60_000;

/** The keys a protocol in a set may carry here; anything else fails loudly. */
const PROTOCOL_KEYS = new Set(["label", "auto_blank", "spad", "protocol_repeats"]);

/** The numeric commands the firmware's switch knows besides 1000 (hello) and 1007 (device_info). */
const KNOWN_CODES = new Set([1008, 1027, 1031, 1053, 1078, 2007, 4048]);

/**
 * The names the firmware's switch knows besides hello, device_info and ledDac. Some sit behind
 * compile flags a build may leave off; those not answered below fail loudly rather than guess.
 */
const KNOWN_COMMANDS = new Set([
  "battery",
  "bleed3",
  "bt_init",
  "bt_setup",
  "btat",
  "calibrate_magnetometer",
  "caliq_chk",
  "compass",
  "compiled",
  "configure_bluetooth",
  "cr",
  "cut_through",
  "dac_init",
  "dac_reset",
  "dact",
  "date",
  "det",
  "device_mod",
  "device_time",
  "dw",
  "expr",
  "extDac",
  "ext_par_calib",
  "ext_par_led_calib",
  "ext_par_led_calib_6",
  "ext_par_sensor_calib",
  "feed_watchdog",
  "frr",
  "frrpd",
  "getCalTimes",
  "get_radio",
  "gs_air",
  "hall",
  "hum",
  "iRb",
  "iWb",
  "ind",
  "indOff",
  "interp",
  "ledPar",
  "ledSetPar",
  "ledsOff",
  "lights",
  "mag_address",
  "mag_scale",
  "mem",
  "miniq",
  "owv",
  "p2p",
  "par",
  "par_max_setting",
  "par_to_dac_lin",
  "par_tweak",
  "print_color_cal",
  "print_date",
  "print_spad_cal",
  "print_thickness_standards",
  "pulse",
  "qcq_par",
  "qlight",
  "qoff",
  "qpar",
  "qpar_led_cal",
  "read_analog",
  "read_caliq_time",
  "read_pin",
  "reboot",
  "ref_ext",
  "ref_int",
  "reset",
  "reset_detector_offsets",
  "s",
  "scan_i2c",
  "send_radio",
  "setCalOK",
  "setOcpD",
  "set_blink_mode",
  "set_blink_status",
  "set_cal_times",
  "set_caliq_time",
  "set_colorcal1",
  "set_colorcal2",
  "set_colorcal3",
  "set_colorcal_blanks",
  "set_cp",
  "set_dac",
  "set_detector_offset",
  "set_device_info",
  "set_led_par",
  "set_led_to_qpar",
  "set_mag_orientation",
  "set_magnetometer",
  "set_op",
  "set_open_closed_positions",
  "set_par",
  "set_par_dark",
  "set_par_to_dac_calibration",
  "set_pilot_blink",
  "set_qpar",
  "set_ref_trace",
  "set_shutdown_time",
  "set_thickness",
  "set_updated",
  "set_user_defined",
  "sexpr",
  "sim_cmd",
  "sim_start",
  "simfile",
  "simpar",
  "single_pulse",
  "sleep",
  "spad_cal",
  "spm",
  "square",
  "start_watchdog",
  "stop_watchdog",
  "test_detector",
  "thick",
  "thickness_standards",
  "thp",
  "txt",
  "updated",
  "upgrade",
  "usb_on",
  "v",
  "xRb",
  "xRd",
  "xRf",
  "xRl",
  "xRs",
  "xWb",
  "xWd",
  "xWf",
  "xWl",
  "xWs",
]);

/** What a simulated MultispeQ reports about itself. */
export interface MultispeqIdentity {
  /** The four bytes the EEPROM holds, printed most significant first as `aa:bb:cc:dd`. */
  deviceId: number;
  batteryPercent: number;
}

export interface MultispeqConsoleOptions {
  /** Whether nobody ever wrote the unit's memory, as on one fresh from assembly. */
  isMemoryErased?: boolean;
}

type Intake =
  | { kind: "idle" }
  | { kind: "command"; text: string }
  | {
      kind: "argument";
      text: string;
      taken: string[];
      wants: number;
      then: (taken: string[]) => ReplySegment[];
    }
  | { kind: "protocol"; text: string };

/** One `[index, light, detector, pulse size, target]` entry of an auto_blank list. */
type AutoBlankEntry = [number, number, number, number, number];

/** What auto_blank stores per index for the protocols after it, as the EEPROM keeps it. */
interface Blank {
  light: number;
  detector: number;
  gain: number;
  amplitude: number;
}

/** `isprint()`: the printable ASCII range. */
const isPrintable = (c: string): boolean => c >= " " && c <= "~";
const isAlphanumeric = (c: string): boolean => /^[A-Za-z0-9]$/.test(c);

/** C's strtod truncated to an int, as ledDac stores what Serial_Input_Double() returns. */
function argumentInt(text: string): number {
  const parsed = Number.parseFloat(text);
  return Number.isNaN(parsed) ? 0 : Math.trunc(parsed);
}

/** Serial_Input_Double() stored in a float: an empty argument is NaN, other text is strtod's. */
function argumentFloat(text: string): number {
  if (text === "") {
    return Number.NaN;
  }
  const parsed = Number.parseFloat(text);
  return Math.fround(Number.isNaN(parsed) ? 0 : parsed);
}

/** Serial_Print(float, places): dtostrf, which prints NaN as nan. */
function printFloat(value: number, places: number): string {
  return Number.isNaN(value) ? "nan" : value.toFixed(places);
}

/** rn(): the memory print and the spad array show NaN as -1. */
function printStored(value: number, places: number): string {
  return printFloat(Number.isNaN(value) ? -1 : value, places);
}

/** perform_absorbance() prints a NaN reading as the integer -1. */
function printReading(value: number, places: number): string {
  return Number.isNaN(value) ? "-1" : value.toFixed(places);
}

/** crc32_byte() over every byte printed since the command started, in uppercase hex. */
function crc32Hex(text: string): string {
  let crc = 0xffffffff;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (~crc >>> 0).toString(16).toUpperCase().padStart(8, "0");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAutoBlankEntry(value: unknown): value is AutoBlankEntry {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    value.every((part) => typeof part === "number" && Number.isFinite(part))
  );
}

/** A MultispeQ's console on USB, driving LEDs that shine on the bench. */
export class MultispeqConsole implements SimulatedUnit {
  private intake: Intake = { kind: "idle" };
  private readonly isMemoryErased: boolean;
  private readonly spad: typeof SPAD_BEFORE_CALIBRATION;
  private readonly calTimes: number[];
  private readonly blanks = new Map<number, Blank>();
  private runIndex = 0;

  /** `cards` is what sits in the clamp; a unit without them runs no protocol. */
  constructor(
    readonly id: string,
    private readonly leds: LedPanel,
    private readonly identity: MultispeqIdentity,
    private readonly cards?: ChlorophyllCards,
    options: MultispeqConsoleOptions = {},
  ) {
    this.isMemoryErased = options.isMemoryErased ?? false;
    this.spad = { ...(this.isMemoryErased ? ERASED_SPAD : SPAD_BEFORE_CALIBRATION) };
    this.calTimes = Array<number>(CALIBRATION_SLOTS).fill(this.isMemoryErased ? -1 : 0);
  }

  /** The SPAD coefficients the unit holds, as the floats its EEPROM keeps. */
  get storedSpad(): typeof SPAD_BEFORE_CALIBRATION {
    return { ...this.spad };
  }

  receive(text: string): ReplySegment[] {
    const output: ReplySegment[] = [];
    for (const c of text) {
      output.push(...this.take(c));
    }

    // Nothing ends a command but "+" or the pause after it, so what is left is run once the
    // write has been quiet that long.
    if (this.intake.kind === "command") {
      const pending = this.intake.text;
      this.intake = { kind: "idle" };
      const reply = this.run(pending).map((segment, index) =>
        index === 0 ? { ...segment, afterMs: segment.afterMs + COMMAND_TIMEOUT_MS } : segment,
      );
      output.push(...reply);
    }
    return output;
  }

  private take(c: string): ReplySegment[] {
    if (this.intake.kind === "idle") {
      this.intake = c === "[" ? { kind: "protocol", text: "" } : { kind: "command", text: "" };
    }

    const isLineEnd = c === "\r" || c === "\n";
    if (this.intake.kind === "protocol") {
      if (!isLineEnd) {
        this.intake.text += c;
        return [];
      }
      const protocol = this.intake.text;
      this.intake = { kind: "idle" };
      return this.runProtocol(protocol);
    }

    if (this.intake.kind === "command") {
      if (c === "+") {
        const command = this.intake.text;
        this.intake = { kind: "idle" };
        return this.run(command);
      }
      if (!isLineEnd) {
        this.intake.text += c;
      }
      if (this.intake.text.length >= COMMAND_MAX_CHARS) {
        const command = this.intake.text.slice(0, COMMAND_MAX_CHARS - 1);
        this.intake = { kind: "idle" };
        return this.run(command);
      }
      return [];
    }

    if (c === "+") {
      this.intake.taken.push(this.intake.text);
      this.intake.text = "";
    } else if (!isLineEnd) {
      this.intake.text += c;
      if (this.intake.text.length >= ARGUMENT_MAX_CHARS) {
        this.intake.taken.push(this.intake.text.slice(0, ARGUMENT_MAX_CHARS - 1));
        this.intake.text = "";
      }
    }

    if (this.intake.taken.length === this.intake.wants) {
      const { taken, then } = this.intake;
      this.intake = { kind: "idle" };
      return then(taken);
    }
    return [];
  }

  /** Reads `wants` arguments, each up to a "+", waiting for them as long as it takes. */
  private readArguments(wants: number, then: (taken: string[]) => ReplySegment[]): ReplySegment[] {
    this.intake = { kind: "argument", text: "", taken: [], wants, then };
    return [];
  }

  /** do_command(): cut at the first control character, ignore what does not start alphanumeric. */
  private run(received: string): ReplySegment[] {
    const firstControl = [...received].findIndex((c) => !isPrintable(c));
    const choose = firstControl < 0 ? received : received.slice(0, firstControl);
    const first = choose.charAt(0);
    if (first === "" || !isAlphanumeric(first)) {
      return [];
    }

    const isNumeric = /^[0-9]$/.test(first);
    const code = isNumeric ? Number.parseInt(choose, 10) : undefined;
    if (choose === "hello" || code === 1000) {
      return this.print(`${DEVICE_NAME} Ready\n`);
    }
    if (choose === "device_info" || code === 1007) {
      return this.print(this.deviceInfo());
    }
    if (choose === "ledDac") {
      return this.readArguments(2, ([led = "", level = ""]) => {
        this.leds.drive(argumentInt(led), argumentInt(level));
        return [];
      });
    }
    const spadKey = SPAD_SETTERS.get(choose);
    if (spadKey !== undefined) {
      return this.readArguments(1, ([value = ""]) => {
        this.spad[spadKey] = argumentFloat(value);
        return [];
      });
    }
    if (choose === "setCalTime") {
      return this.readArguments(1, ([slot = ""]) => this.setCalTime(argumentInt(slot)));
    }
    if (choose === "print_memory") {
      return this.print(this.memory());
    }

    const isKnown = code === undefined ? KNOWN_COMMANDS.has(choose) : KNOWN_CODES.has(code);
    if (isKnown) {
      throw new Error(`The simulated MultispeQ does not answer "${choose}" yet`);
    }
    return this.print(`bad command:${choose}\n`);
  }

  private print(text: string): ReplySegment[] {
    return [{ afterMs: 0, text }];
  }

  /** get_set_device_info(0): a unit whose update flag is not 10. It ends on the brace, with no newline. */
  private deviceInfo(): string {
    return (
      `${this.printId()}"device_battery":${this.identity.batteryPercent},"device_firmware":${DEVICE_FIRMWARE}` +
      `,"configuration":${JSON.stringify(CONFIGURATION)},"settings":${SETTINGS_PLACEHOLDER}}`
    );
  }

  /** print_id(): the JSON's opening, up to and including the comma after the id. */
  private printId(): string {
    const id = (this.identity.deviceId >>> 0).toString(16).padStart(8, "0");
    const deviceId = [0, 2, 4, 6].map((start) => id.slice(start, start + 2)).join(":");
    return `{"device_name":"${DEVICE_NAME}","device_version":"${DEVICE_VERSION}","device_id":"${deviceId}",`;
  }

  /** setCalTimes(): stamps a slot with the clock's seconds, and says error for a slot it lacks. */
  private setCalTime(slot: number): ReplySegment[] {
    const isSlot = slot >= 0 && slot < CALIBRATION_SLOTS;
    if (!isSlot) {
      return this.print("error");
    }
    this.calTimes[slot] = Math.floor(Date.now() / 1000);
    return [];
  }

  /** print_calibrations(false): it ends on the brace, with no newline and no CRC. */
  private memory(): string {
    const beforeSpad = this.isMemoryErased ? ERASED_BEFORE_SPAD : WRITTEN_BEFORE_SPAD;
    const afterSpad = this.isMemoryErased ? ERASED_AFTER_SPAD : WRITTEN_AFTER_SPAD;

    return (
      `${this.printId()}${MEMORY_BEFORE_CAL_TIMES}"calTimes":[${this.calTimes.join(",")},0],` +
      `${beforeSpad}"spad_scale":${printStored(this.spad.scale, 3)},` +
      `"spad_offset":${printStored(this.spad.offset, 3)},"spad_yint":${printStored(this.spad.yint, 3)},` +
      `${afterSpad}}`
    );
  }

  /**
   * do_protocol() for a list holding one protocol set, each protocol run in turn against the
   * panel in the clamp. The reply closes on a CRC and a newline.
   */
  private runProtocol(received: string): ReplySegment[] {
    const protocols = this.protocolSet(received);
    this.runIndex += 1;

    const set = protocols.map((protocol) => this.runOne(protocol)).join(",");
    const reply =
      `${this.printId()}"device_battery":${this.identity.batteryPercent},"device_firmware":${DEVICE_FIRMWARE},` +
      `"sample":[{"ri":[${this.runIndex},0],"protocol_id":"","set": [${set}]}]}`;
    return this.print(`${reply}${crc32Hex(reply)}\n`);
  }

  private protocolSet(received: string): Record<string, unknown>[] {
    const parsed: unknown = JSON.parse(received);
    const set: unknown = Array.isArray(parsed) && parsed.length === 1 ? parsed.at(0) : undefined;
    const protocols = isRecord(set) ? set._protocol_set_ : undefined;
    if (!Array.isArray(protocols) || !protocols.every(isRecord)) {
      throw new Error(
        `The simulated MultispeQ runs only a list of one protocol set, not ${received}`,
      );
    }
    return protocols;
  }

  /** One protocol of the set: its label, then auto_blank or the spad measurement, then no raw data. */
  private runOne(protocol: Record<string, unknown>): string {
    const unknownKey = Object.keys(protocol).find((key) => !PROTOCOL_KEYS.has(key));
    if (unknownKey !== undefined) {
      throw new Error(`The simulated MultispeQ does not run a protocol with "${unknownKey}" yet`);
    }

    const label = typeof protocol.label === "string" ? `"label":"${protocol.label}",` : "";
    const autoBlank = protocol.auto_blank === undefined ? "" : this.autoBlank(protocol.auto_blank);
    const spad = protocol.spad === undefined ? "" : this.measureSpad();
    return `{${label}${autoBlank}${spad}"data_raw":[]}`;
  }

  private clampedCards(): ChlorophyllCards {
    if (this.cards === undefined) {
      throw new Error("The simulated MultispeQ has no chlorophyll cards to measure");
    }
    return this.cards;
  }

  /** perform_auto_blank() with its blank flag set: finds each LED's setting and stores the blank. */
  private autoBlank(entries: unknown): string {
    if (!Array.isArray(entries) || !entries.every(isAutoBlankEntry)) {
      throw new Error(
        "The simulated MultispeQ takes auto_blank as [index, light, detector, pulse size, target] lists",
      );
    }

    const cards = this.clampedCards();
    // Declared once for the whole list and never reset, so every LED after the first starts fine.
    let step = COARSE_STEP;
    const printed = entries.map(([index, light, detector, pulseSize, target]) => {
      const read = (setting: number) => cards.counts(light, Math.trunc(setting));

      let setting = 1;
      for (let attempt = 0; attempt < MAX_STEPS; attempt++) {
        const previous = setting;
        setting *= step;
        if (setting <= previous + 2) {
          setting += 3;
        }
        if (setting > MAX_DAC) {
          setting = MAX_DAC;
          break;
        }
        if (read(setting) > target) {
          break;
        }
      }

      setting /= step;
      step = FINE_STEP;
      for (let attempt = 0; attempt < 5; attempt++) {
        setting *= step;
        if (read(setting) > target) {
          break;
        }
      }

      let gain = Math.trunc(-setting / step);
      for (let attempt = 0; attempt < 10 && read(-gain) > BLANK_CEILING; attempt++) {
        gain = Math.trunc(gain * 0.9);
      }

      const amplitude = Math.fround(read(-gain));
      this.blanks.set(index, { light, detector, gain, amplitude });
      return `[${index},${light},${detector},${pulseSize},${gain},${amplitude.toFixed(0)}]`;
    });
    return `"auto_blank":[${printed.join(",")}],`;
  }

  /** perform_absorbance() for the spad key: the red and NIR LEDs against their blanks, then SPAD. */
  private measureSpad(): string {
    const cards = this.clampedCards();
    let red = 0;
    let nir = 0;

    const printed = SPAD_BLANK_INDEXES.map((index) => {
      const blank = this.blanks.get(index);
      if (blank === undefined) {
        throw new Error(
          `The simulated MultispeQ has no blank at index ${index}; run auto_blank first`,
        );
      }

      const sample = Math.fround(cards.counts(blank.light, -blank.gain));
      const offset = blank.light === RED_LED ? this.spad.offset : 0;
      const isMeasurable = blank.amplitude - offset > 0 && sample - offset > 0;
      const absorbance = isMeasurable
        ? Math.fround(Math.log10(blank.amplitude - offset) - Math.log10(sample - offset))
        : -9999;
      if (blank.light === RED_LED) {
        red = absorbance;
      } else if (blank.light === NIR_LED) {
        nir = absorbance;
      }

      const wavelength = LAMBDA_NAMES[blank.light - 1] ?? 0;
      return (
        `[${printReading(sample, 2)},${printReading(blank.amplitude, 2)},${printReading(offset, 2)},` +
        `${printReading(absorbance, 6)},${blank.light},${blank.detector},${wavelength}]`
      );
    });

    const spad = Math.fround((red - nir) * this.spad.scale + this.spad.yint);
    return (
      `"absorbance":[${printed.join(",")}],"spad":[${printFloat(spad, 3)},` +
      `${printStored(this.spad.scale, 3)},${printStored(this.spad.offset, 3)},${printStored(this.spad.yint, 3)}],`
    );
  }
}
