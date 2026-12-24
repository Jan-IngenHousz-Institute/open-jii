import { describe, expect, it } from "vitest";

import {
  CLIPPED_POINT,
  LIT_POINT,
  SATURATED_POINT,
  specRawPayload,
  specRawReplyFrame,
} from "../testing/ambit-spec-raw-frame.ts";
import {
  AmbitSpecRawRefused,
  afterReplyStart,
  decodeSpecRawReply,
  specRawCommandFrame,
} from "./spec-raw.ts";

/** The decoder's input: the bytes after the start byte, the end byte included. */
function afterStartOf(frame: Uint8Array): Uint8Array {
  return frame.subarray(1);
}

describe("specRawCommandFrame", () => {
  it("is 0xA0 and exactly eight command bytes, the opcode first", () => {
    expect([...specRawCommandFrame()]).toEqual([0xa0, 35, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("afterReplyStart", () => {
  it("skips the text the console printed ahead of the start byte", () => {
    const text = new TextEncoder().encode("NEW Ambit Ready\n");
    const frame = specRawReplyFrame(specRawPayload(LIT_POINT));

    const afterStart = afterReplyStart(new Uint8Array([...text, ...frame]));

    expect(afterStart).toEqual(afterStartOf(frame));
  });

  it("holds nothing until the start byte arrives", () => {
    expect(afterReplyStart(new TextEncoder().encode("partial log line"))).toBeNull();
  });
});

describe("decodeSpecRawReply", () => {
  it("reads every field at the offset the firmware writes it", () => {
    const reading = decodeSpecRawReply(afterStartOf(specRawReplyFrame(specRawPayload(LIT_POINT))));

    expect(reading).toEqual({
      format: 1,
      atime: 99,
      astep: 499,
      gain_low: 4,
      gain_high: 3,
      flags: 0,
      sat_mask: 0,
      clip_mask: 0,
      raw: LIT_POINT.raw,
      chan: LIT_POINT.chan,
      par: 412.5,
      par_tier2: 398.25,
    });
  });

  it("reads a saturated point's flag and the channel that hit full scale", () => {
    const reading = decodeSpecRawReply(
      afterStartOf(specRawReplyFrame(specRawPayload(SATURATED_POINT))),
    );

    expect(reading.flags).toBe(0b01);
    expect(reading.sat_mask).toBe(0b10_0000_0000);
    expect(reading.raw[9]).toBe(50_000);
    expect(reading.clip_mask).toBe(0);
  });

  it("reads a clipped point's flag and the channels clipped at their offsets", () => {
    const reading = decodeSpecRawReply(
      afterStartOf(specRawReplyFrame(specRawPayload(CLIPPED_POINT))),
    );

    expect(reading.flags).toBe(0b10);
    expect(reading.clip_mask).toBe(0b01_0000_0001);
    expect(reading.chan[0]).toBe(0);
    expect(reading.chan[8]).toBe(0);
    expect(reading.sat_mask).toBe(0);
  });

  it("reads the calibration bits in the flags word's high byte apart from the conditions", () => {
    const reading = decodeSpecRawReply(
      afterStartOf(
        specRawReplyFrame(specRawPayload({ ...SATURATED_POINT, flags: (1 << 9) | (1 << 8) | 1 })),
      ),
    );

    expect(reading.flags).toBe(0x0301);
  });

  it("refuses the 32-byte answer of firmware from before the three-tier rewrite", () => {
    const legacy = new Uint8Array(32);
    legacy[0] = 1;

    expect(() => decodeSpecRawReply(afterStartOf(specRawReplyFrame(legacy)))).toThrow(
      new AmbitSpecRawRefused(
        "This Ambit's firmware predates the three-tier rewrite: its cmd 35 answers the 32-byte reading, which has no tier-2 PAR to calibrate against",
      ),
    );
  });

  it.each([31, 33, 79, 81])("refuses a %i-byte payload rather than reading it", (length) => {
    const payload = new Uint8Array(length);
    payload[0] = 1;

    expect(() => decodeSpecRawReply(afterStartOf(specRawReplyFrame(payload)))).toThrow(
      `The Ambit's cmd 35 answer held ${String(length)} bytes; a reading holds 80`,
    );
  });

  it("refuses a format it does not know", () => {
    const frame = specRawReplyFrame(specRawPayload({ ...LIT_POINT, format: 2 }));

    expect(() => decodeSpecRawReply(afterStartOf(frame))).toThrow(
      "The Ambit's cmd 35 answer is format 2; the platform reads format 1",
    );
  });

  it("refuses an answer that never reached its end byte", () => {
    const cut = afterStartOf(specRawReplyFrame(specRawPayload(LIT_POINT))).subarray(0, 60);

    expect(() => decodeSpecRawReply(cut)).toThrow(
      "The Ambit's cmd 35 answer did not end with its end byte",
    );
  });
});
