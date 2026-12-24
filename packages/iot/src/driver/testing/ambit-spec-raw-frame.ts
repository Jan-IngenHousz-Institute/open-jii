/** One cmd 35 reading as the firmware writes it: `run_esp.cpp`, case 35, memcpy by memcpy. */
export interface SpecRawFields {
  format?: number;
  atime: number;
  gainLow: number;
  gainHigh: number;
  astep: number;
  flags: number;
  satMask: number;
  clipMask: number;
  raw: number[];
  chan: number[];
  par: number;
  parTier2: number;
}

/** A lamp-lit point at the pinned exposure, nothing saturated or clipped. */
export const LIT_POINT: SpecRawFields = {
  atime: 99,
  gainLow: 4,
  gainHigh: 3,
  astep: 499,
  flags: 0,
  satMask: 0,
  clipMask: 0,
  raw: [1210, 2405, 3020, 3311, 4102, 4250, 3998, 2875, 640, 9120],
  chan: [10.5, 21.25, 30, 33.5, 41, 42.75, 40, 28.5, 1.5, 91],
  par: 412.5,
  parTier2: 398.25,
};

/** `flags` bit 0 with channel 9 (Clear) at the full scale of a 99/499 exposure. */
export const SATURATED_POINT: SpecRawFields = {
  ...LIT_POINT,
  flags: 0b01,
  satMask: 1 << 9,
  raw: [...LIT_POINT.raw.slice(0, 9), 50_000],
};

/** `flags` bit 1 with F1 and NIR clipped at their dark offsets. */
export const CLIPPED_POINT: SpecRawFields = {
  ...LIT_POINT,
  flags: 0b10,
  clipMask: (1 << 0) | (1 << 8),
  raw: [0, ...LIT_POINT.raw.slice(1, 8), 0, LIT_POINT.raw[9]],
  chan: [0, ...LIT_POINT.chan.slice(1, 8), 0, LIT_POINT.chan[9]],
};

/** The 80-byte payload, every field at the offset the firmware copies it to, little-endian. */
export function specRawPayload(fields: SpecRawFields): Uint8Array {
  const payload = new Uint8Array(80);
  const view = new DataView(payload.buffer);

  view.setUint8(0, fields.format ?? 1);
  view.setUint8(1, fields.atime);
  view.setUint8(2, fields.gainLow);
  view.setUint8(3, fields.gainHigh);
  view.setUint16(4, fields.astep, true);
  view.setUint16(6, fields.flags, true);
  view.setUint16(8, fields.satMask, true);
  view.setUint16(10, fields.clipMask, true);
  fields.raw.forEach((count, index) => view.setUint16(12 + index * 2, count, true));
  fields.chan.forEach((value, index) => view.setFloat32(32 + index * 4, value, true));
  view.setFloat32(72, fields.par, true);
  view.setFloat32(76, fields.parTier2, true);

  return payload;
}

/** `ESP_CMD_DONE` (0xA1), the payload, `ESP_CMD_END` (0xF0). */
export function specRawReplyFrame(payload: Uint8Array): Uint8Array {
  return new Uint8Array([0xa1, ...payload, 0xf0]);
}
