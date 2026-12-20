// Follows the MultispeQ firmware at ea1f8c5: the idle loop and command intake in src/loop.cpp,
// Serial_Input_Chars() in src/serial.cpp, the console commands in src/do_command_DMK.h and
// src/loop-switch-jz.h, and the identity in src/loop.cpp's get_set_device_info() with the
// build's values in src/defines.h.
import type { LedPanel } from "./bench-model.ts";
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
/** ledDac reads the LED and the level, each up to a "+", and waits for them as long as it takes. */
const LED_DAC_ARGUMENTS = 2;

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
  "print_memory",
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
  "setCalTime",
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
  "set_spad_offset",
  "set_spad_scale",
  "set_spad_yint",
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

type Intake =
  | { kind: "idle" }
  | { kind: "command"; text: string }
  | { kind: "argument"; text: string; taken: string[] };

/** `isprint()`: the printable ASCII range. */
const isPrintable = (c: string): boolean => c >= " " && c <= "~";
const isAlphanumeric = (c: string): boolean => /^[A-Za-z0-9]$/.test(c);

/** C's strtod truncated to an int, as ledDac stores what Serial_Input_Double() returns. */
function argumentInt(text: string): number {
  const parsed = Number.parseFloat(text);
  return Number.isNaN(parsed) ? 0 : Math.trunc(parsed);
}

/** A MultispeQ's console on USB, driving LEDs that shine on the bench. */
export class MultispeqConsole implements SimulatedUnit {
  private intake: Intake = { kind: "idle" };

  constructor(
    readonly id: string,
    private readonly leds: LedPanel,
    private readonly identity: MultispeqIdentity,
  ) {}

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
      const reply = this.run(pending);
      const [first, ...rest] = reply;
      if (first !== undefined) {
        output.push({ ...first, afterMs: first.afterMs + COMMAND_TIMEOUT_MS }, ...rest);
      }
    }
    return output;
  }

  private take(c: string): ReplySegment[] {
    if (this.intake.kind === "idle") {
      if (c === "[") {
        throw new Error("The simulated MultispeQ does not run measurement protocols yet");
      }
      this.intake = { kind: "command", text: "" };
    }

    const isLineEnd = c === "\r" || c === "\n";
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

    if (this.intake.taken.length === LED_DAC_ARGUMENTS) {
      const [led = "", level = ""] = this.intake.taken;
      this.intake = { kind: "idle" };
      this.leds.drive(argumentInt(led), argumentInt(level));
    }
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
      this.intake = { kind: "argument", text: "", taken: [] };
      return [];
    }

    const isKnown =
      code === undefined ? KNOWN_COMMANDS.has(choose) : KNOWN_CODES.has(code);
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
    const id = (this.identity.deviceId >>> 0).toString(16).padStart(8, "0");
    const deviceId = [0, 2, 4, 6].map((start) => id.slice(start, start + 2)).join(":");
    return (
      `{"device_name":"${DEVICE_NAME}","device_version":"${DEVICE_VERSION}","device_id":"${deviceId}",` +
      `"device_battery":${this.identity.batteryPercent},"device_firmware":${DEVICE_FIRMWARE}` +
      `,"configuration":${JSON.stringify(CONFIGURATION)},"settings":${SETTINGS_PLACEHOLDER}}`
    );
  }
}
