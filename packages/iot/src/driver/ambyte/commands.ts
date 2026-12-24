/**
 * Ambyte console v1 and framed service v1, from the firmware's docs/usb-maintenance.md and the
 * console it registers in components/CLI/CLI.c. A command is its request line plus the reader
 * of a successful reply, so `cfg get`, `cfg set` and the schedule staging join as more entries
 * of the same two shapes; refusals are recognised once, in the driver, for every one. `reboot`
 * does not fit: the unit resets without a prompt, so it needs its own completion rule.
 */
import type {
  AmbyteClockReading,
  AmbyteIdentity,
  AmbyteServiceVersion,
  AmbyteWifiReading,
} from "./interface.ts";
import {
  readIdentityReply,
  readRtcSetReply,
  readServiceBound,
  readServiceExit,
  readServiceVersion,
  readStatusWifi,
} from "./response-parsers.ts";

// prettier-ignore
export const AMBYTE_COMMANDS = {
  IDENTITY: "identity", // one JSON line, contract v1
  RTC:      "rtc",      // rtc | rtc set <epoch> | rtc set <YYYY-MM-DD> <HH:MM:SS> (UTC); outside the v1 capability list
  STATUS:   "status",   // human-readable lines, Wi-Fi among them; outside the v1 capability list
  SERVICE:  "svc",      // enter the framed service; the reply is a correlation-zero ready frame
} as const;

// prettier-ignore
export const AMBYTE_SERVICE_ACTIONS = {
  VERSION: "svc.version", // read before trusting capabilities; no binding needed
  BIND:    "svc.bind",    // svc.bind <store>, required by every mutation and result lookup
  EXIT:    "svc.exit",    // back to the plain console; staging and results stay
} as const;

/** A console reply, collected up to the prompt that follows it. */
export interface AmbyteConsoleReply {
  /** Physical lines, trailing CR and LF removed, escapes kept. */
  lines: string[];
  /** What the unit printed of its own: no echo, prompt, blank line or error marker. */
  unitLines: string[];
}

export interface AmbyteConsoleCommand<T> {
  /** The command as a refusal names it, such as `rtc set`. */
  name: string;
  /** The request line, without its terminator. */
  line: string;
  timeoutMs?: number;
  /** A successful reply's value; throws when the reply does not say what success says. */
  read: (reply: AmbyteConsoleReply) => T;
}

export interface AmbyteServiceAction<T> {
  /** The request body inside the frame. */
  body: string;
  /** The value of an `ok:true` response; throws on a schema it does not know. */
  read: (response: Record<string, unknown>) => T;
}

export const AMBYTE_IDENTITY: AmbyteConsoleCommand<AmbyteIdentity> = {
  name: AMBYTE_COMMANDS.IDENTITY,
  line: AMBYTE_COMMANDS.IDENTITY,
  read: readIdentityReply,
};

/** Sets the RTC to UTC epoch seconds; it applies at once and the unit reads it back. */
export function ambyteRtcSet(epochSeconds: number): AmbyteConsoleCommand<AmbyteClockReading> {
  if (!Number.isSafeInteger(epochSeconds) || epochSeconds < 0) {
    throw new RangeError(`rtc set takes whole epoch seconds, not ${epochSeconds}`);
  }
  return {
    name: `${AMBYTE_COMMANDS.RTC} set`,
    line: `${AMBYTE_COMMANDS.RTC} set ${epochSeconds}`,
    read: readRtcSetReply,
  };
}

/** `status` also reads the event store and the charger, so it can hold the console for a while. */
const STATUS_TIMEOUT_MS = 10_000;

/** The Wi-Fi line of `status`, null when the reply has none that reads whole. */
export const AMBYTE_STATUS_WIFI: AmbyteConsoleCommand<AmbyteWifiReading | null> = {
  name: AMBYTE_COMMANDS.STATUS,
  line: AMBYTE_COMMANDS.STATUS,
  timeoutMs: STATUS_TIMEOUT_MS,
  read: readStatusWifi,
};

export const AMBYTE_SERVICE_VERSION: AmbyteServiceAction<AmbyteServiceVersion> = {
  body: AMBYTE_SERVICE_ACTIONS.VERSION,
  read: readServiceVersion,
};

export function ambyteServiceBind(store: string): AmbyteServiceAction<void> {
  return { body: `${AMBYTE_SERVICE_ACTIONS.BIND} ${store}`, read: readServiceBound };
}

export const AMBYTE_SERVICE_EXIT: AmbyteServiceAction<void> = {
  body: AMBYTE_SERVICE_ACTIONS.EXIT,
  read: readServiceExit,
};
