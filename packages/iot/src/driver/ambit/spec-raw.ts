/**
 * Binary cmd 35, `get_spec_raw`: the only reading that carries the tier-2 PAR a slope and
 * intercept are fitted against. Layout from the firmware's `run_esp.cpp`, case 35.
 */

/** Opens every binary command: this byte, then exactly eight command bytes. */
export const AMBIT_BINARY_COMMAND_START = 0xa0;
export const AMBIT_BINARY_COMMAND_BYTES = 8;

/** Opens the answer to a binary command. The console's own text is ASCII, so never this. */
export const AMBIT_BINARY_REPLY_START = 0xa1;
export const AMBIT_BINARY_REPLY_END = 0xf0;

export const SPEC_RAW_OPCODE = 35;
export const SPEC_RAW_PAYLOAD_BYTES = 80;
export const SPEC_RAW_FORMAT = 1;
export const SPEC_CHANNEL_COUNT = 10;

/** What firmware from before the three-tier rewrite answers cmd 35 with, under the same format. */
export const LEGACY_SPEC_RAW_PAYLOAD_BYTES = 32;

/** Byte offsets in the payload, named as the firmware names the fields. All little-endian. */
const SPEC_RAW_OFFSET = {
  format: 0,
  atime: 1,
  gain_low: 2,
  gain_high: 3,
  astep: 4,
  flags: 6,
  sat_mask: 8,
  clip_mask: 10,
  raw: 12,
  chan: 32,
  par: 72,
  par_tier2: 76,
} as const;

const U16_BYTES = 2;
const F32_BYTES = 4;

export interface AmbitSpecRawReading {
  format: number;
  atime: number;
  astep: number;
  /** `as7341_gain_t` ordinals, not multipliers: n means 0.5 x 2^n. */
  gain_low: number;
  gain_high: number;
  flags: number;
  sat_mask: number;
  clip_mask: number;
  /** Unscaled counts, F1..F8, NIR, Clear. */
  raw: number[];
  chan: number[];
  /** Tier 3: par_slope x par_tier2 + par_intercept. */
  par: number;
  par_tier2: number;
}

export function specRawCommandFrame(): Uint8Array {
  const frame = new Uint8Array(1 + AMBIT_BINARY_COMMAND_BYTES);
  frame[0] = AMBIT_BINARY_COMMAND_START;
  frame[1] = SPEC_RAW_OPCODE;
  return frame;
}

/** A whole reading after the start byte: the payload, then the end byte. */
export const SPEC_RAW_REPLY_BYTES = SPEC_RAW_PAYLOAD_BYTES + 1;

/**
 * What arrived after the reply's start byte, so text the console printed ahead of it is
 * skipped. Null until the start byte arrives.
 */
export function afterReplyStart(received: Uint8Array): Uint8Array | null {
  const start = received.indexOf(AMBIT_BINARY_REPLY_START);
  return start === -1 ? null : received.subarray(start + 1);
}

/** A reply that is not a cmd 35 reading this platform can read. */
export class AmbitSpecRawRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AmbitSpecRawRefused";
  }
}

/**
 * Decodes a reply framed as start byte, payload, end byte. A wrong length or an unknown
 * format is refused rather than read as a reading.
 */
export function decodeSpecRawReply(reply: Uint8Array): AmbitSpecRawReading {
  const isEnded = reply[reply.length - 1] === AMBIT_BINARY_REPLY_END;
  if (!isEnded) {
    throw new AmbitSpecRawRefused("The Ambit's cmd 35 answer did not end with its end byte");
  }

  const payload = reply.subarray(0, -1);
  if (payload.length === LEGACY_SPEC_RAW_PAYLOAD_BYTES) {
    throw new AmbitSpecRawRefused(
      "This Ambit's firmware predates the three-tier rewrite: its cmd 35 answers the 32-byte reading, which has no tier-2 PAR to calibrate against",
    );
  }
  if (payload.length !== SPEC_RAW_PAYLOAD_BYTES) {
    throw new AmbitSpecRawRefused(
      `The Ambit's cmd 35 answer held ${String(payload.length)} bytes; a reading holds ${String(SPEC_RAW_PAYLOAD_BYTES)}`,
    );
  }

  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const format = view.getUint8(SPEC_RAW_OFFSET.format);
  if (format !== SPEC_RAW_FORMAT) {
    throw new AmbitSpecRawRefused(
      `The Ambit's cmd 35 answer is format ${String(format)}; the platform reads format ${String(SPEC_RAW_FORMAT)}`,
    );
  }

  const channels = Array.from({ length: SPEC_CHANNEL_COUNT }, (_, index) => index);

  return {
    format,
    atime: view.getUint8(SPEC_RAW_OFFSET.atime),
    astep: view.getUint16(SPEC_RAW_OFFSET.astep, true),
    gain_low: view.getUint8(SPEC_RAW_OFFSET.gain_low),
    gain_high: view.getUint8(SPEC_RAW_OFFSET.gain_high),
    flags: view.getUint16(SPEC_RAW_OFFSET.flags, true),
    sat_mask: view.getUint16(SPEC_RAW_OFFSET.sat_mask, true),
    clip_mask: view.getUint16(SPEC_RAW_OFFSET.clip_mask, true),
    raw: channels.map((index) => view.getUint16(SPEC_RAW_OFFSET.raw + index * U16_BYTES, true)),
    chan: channels.map((index) => view.getFloat32(SPEC_RAW_OFFSET.chan + index * F32_BYTES, true)),
    par: view.getFloat32(SPEC_RAW_OFFSET.par, true),
    par_tier2: view.getFloat32(SPEC_RAW_OFFSET.par_tier2, true),
  };
}
