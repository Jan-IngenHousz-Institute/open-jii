/**
 * Ambit console commands, sourced from the firmware's `do_command.h`
 * (Jan-IngenHousz-Institute/ambit, the tree the factory bench flashes) and from the
 * bench procedure itself.
 * The text console is the host-facing contract. Of the binary UART protocol, which faces
 * the Ambyte gateway, only cmd 35 is read: no text command reports the tier-2 PAR.
 */
import { parseBaselineReply } from "./response-parsers.ts";

// prettier-ignore
export const AMBIT_COMMANDS = {
  // Connection / status
  HELLO:        "hello",        // "NEW <name> Ready", the name set_name stored as of the last boot
  CHECK:        "check",        // multi-line hardware diagnostics
  REBOOT:       "reboot",       // ESP.restart(); boot log + config dump follows
  CLEAN_NVS:    "clean_nvs",    // wipe persisted calibration ("NVS cleaned")

  // Measurements
  GET_PAR:      "get_par",      // raw PAR float, then 10 CSV spectral channels
  PAR:          "PAR",          // calibrated PAR (raw x spec coeff), then channels
  TEMP:         "temp",         // "obj\tamb\tobj_r" (MLX90632, 3 floats)
  ARRUN1:       "arrun1",       // arrun1,1,1,2,0,0,1,0,1,<level>,1,\n, two lines, latches the actinic LED
  ARRUN2:       "arrun2",       // arrun2,1,0,2,0,<nh>,<nl>,<fh>,<fl>,<act>,1,\n, two lines, ADPD trace
  BASELINE:     "baseline",     // baseline,0  measures the six-channel ADPD dark vector, persists nothing
  GET_SPEC_CAL: "get_spec_cal", // spectral calibration, one key:value line each; v1.1.4 answers BAD COMMAND
  GET_SPEC_RAW: "get_spec_raw", // binary cmd 35, framed by the driver: raw counts, chan, par, par_tier2

  // Calibration writers (persist to NVS; the firmware replies NOTHING)
  SET_SPEC:     "set_spec",     // set_spec,<float>  PAR gain
  SET_ACT:      "set_act",      // set_act,<float>   actinic LED gain
  SET_EMIT:     "set_emit",     // set_emit,<float>
  SET_NAME:     "set_name",     // set_name,<string>, keeps AMBIT_NAME_MAX_LENGTH characters

  // Writers that do answer
  SET_BASELINE: "set_baseline", // set_baseline,v1,..,v6 (no spaces); persists the dark vector
  SET_PAR_SLOPE: "set_par_slope", // set_par_slope,<float>  tier-3 PAR slope, from 1.2.0
  SET_PAR_ICEPT: "set_par_icept", // set_par_icept,<float>  tier-3 PAR intercept, from 1.2.0
  SET_CURRENTS: "set_currents", // set_currents,0,0,0,  zeroes the pulse currents
} as const;

/**
 * Commands whose reply is silence: fire, settle, then re-verify with hello.
 * Matched by prefix so `set_spec,1.234` hits `set_spec`.
 */
export const AMBIT_SILENT_COMMANDS: readonly string[] = [
  AMBIT_COMMANDS.SET_SPEC,
  AMBIT_COMMANDS.SET_ACT,
  AMBIT_COMMANDS.SET_EMIT,
  AMBIT_COMMANDS.SET_NAME,
];

/**
 * The longest name an Ambit keeps whole. `set_name` reads at most 15 characters and then
 * ends the string on the 15th, so a 15th character is dropped without a word.
 */
export const AMBIT_NAME_MAX_LENGTH = 14;

/** The only line that acknowledges a `set_baseline`; anything else is a refusal. */
export const AMBIT_BASELINE_SAVED = "Baseline saved and verified";

/**
 * The only lines that acknowledge the tier-3 writers. The firmware answers `rejected` for a
 * value outside its bounds and `save failed: <reason>` when the store fails.
 */
export const AMBIT_PAR_SLOPE_SAVED = "PAR slope saved and verified";
export const AMBIT_PAR_INTERCEPT_SAVED = "PAR intercept saved and verified";

/** Carried by the line acknowledging a `set_currents`. */
export const AMBIT_CURRENTS_SET = "Currents set";

/** Closes an `arrun1`, whether the array ran or not; a failed run says so on the line before. */
export const AMBIT_RUN_DONE = "Done";

/** Closes an `arrun2` trace, after one line per channel buffer. A failed run never prints it. */
export const AMBIT_TRACE_DONE = "Data sent";

/** What a run that failed prints, with the firmware's code for why. */
const RUN_FAILED = /^ERROR arrun[12] -?\d+$/;

/** What `baseline` prints in place of the vector when the measurement failed. */
const BASELINE_FAILED = /^Baseline acquisition failed: -?\d+$/;

/**
 * Buffer up to its last line break, so a predicate never matches text the
 * device is still writing and cuts a number in half.
 */
function completedLines(buffer: string): string {
  const lastBreak = buffer.lastIndexOf("\n");
  return lastBreak === -1 ? "" : buffer.slice(0, lastBreak);
}

/** The failure line in a reply, once the device has finished writing it. */
function failureLine(buffer: string, failure: RegExp): string | undefined {
  return completedLines(buffer)
    .split("\n")
    .map((line) => line.trim())
    .find((line) => failure.test(line));
}

export interface AmbitCommandOverride {
  quietWindowMs?: number;
  timeoutMs?: number;
  /**
   * A reply that announces its own end. The quiet window is not used for one, so a
   * pause mid-reply cannot cut it short, and a reply that never ends fails rather
   * than coming back half-collected.
   */
  isComplete?: (buffer: string) => boolean;
  /** The line saying the command failed, for one that reports its failure inside its reply. */
  findFailure?: (buffer: string) => string | undefined;
}

const findRunFailure = (buffer: string) => failureLine(buffer, RUN_FAILED);
const findBaselineFailure = (buffer: string) => failureLine(buffer, BASELINE_FAILED);

/**
 * Per-command overrides where the default quiet window / timeout is wrong, or
 * where the reply itself says when it is finished.
 */
export const AMBIT_COMMAND_OVERRIDES: Record<string, AmbitCommandOverride> = {
  // Diagnostics and reboot dumps pause mid-output for longer than the
  // default window while sensors are probed / the chip restarts.
  [AMBIT_COMMANDS.CHECK]: { quietWindowMs: 1_000, timeoutMs: 15_000 },
  [AMBIT_COMMANDS.REBOOT]: { quietWindowMs: 1_500, timeoutMs: 20_000 },

  // The device samples before it answers, and how many lines precede the vector
  // varies, so nothing but the vector or the failure may end the wait.
  [AMBIT_COMMANDS.BASELINE]: {
    isComplete: (buffer) =>
      parseBaselineReply(completedLines(buffer)) !== null ||
      findBaselineFailure(buffer) !== undefined,
    findFailure: findBaselineFailure,
    timeoutMs: 25_000,
  },

  // One line per channel buffer, with the device pausing between them.
  [AMBIT_COMMANDS.ARRUN2]: {
    isComplete: (buffer) =>
      completedLines(buffer).includes(AMBIT_TRACE_DONE) || findRunFailure(buffer) !== undefined,
    findFailure: findRunFailure,
    timeoutMs: 15_000,
  },

  [AMBIT_COMMANDS.SET_CURRENTS]: {
    isComplete: (buffer) => completedLines(buffer).includes(AMBIT_CURRENTS_SET),
  },

  // Runs the array and prints one line when it has finished, so the wait ends on that
  // rather than on a quiet window that would return before the LED had settled. A failed run
  // prints it too, and ending on the failure would leave it to end the next command.
  [AMBIT_COMMANDS.ARRUN1]: {
    isComplete: (buffer) => completedLines(buffer).includes(AMBIT_RUN_DONE),
    findFailure: findRunFailure,
    timeoutMs: 15_000,
  },

  // A refusal is a complete line too, so any line ends the wait and the caller
  // reads what the device said instead of waiting out the deadline.
  [AMBIT_COMMANDS.SET_BASELINE]: {
    isComplete: (buffer) => completedLines(buffer).trim().length > 0,
  },
  [AMBIT_COMMANDS.SET_PAR_SLOPE]: {
    isComplete: (buffer) => completedLines(buffer).trim().length > 0,
  },
  [AMBIT_COMMANDS.SET_PAR_ICEPT]: {
    isComplete: (buffer) => completedLines(buffer).trim().length > 0,
  },
};

/** Firmware's reply to a command its hash switch does not know. */
export const AMBIT_BAD_COMMAND = "BAD COMMAND";
