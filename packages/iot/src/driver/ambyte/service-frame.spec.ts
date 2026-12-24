import { describe, expect, it } from "vitest";

import { crc32, decodeServiceFrame, encodeServiceFrame } from "./service-frame.ts";

/** The contract's exact LF-terminated codec fixtures, store 0123456789abcdef. */
const FIXTURES = {
  versionRequest: "00000001 svc.version*e97c2d53\n",
  versionResponse:
    '00000001 {"ok":true,"store":"0123456789abcdef","service":1,"actions":["svc.version","svc.bind","svc.result","svc.stats","schedule.begin","p","schedule.commit","svc.abort","svc.wifi.join","svc.wifi.status","svc.exit","svc.active","svc.sensors","svc.sensors.read"],"max_line":248,"chunk":144,"result_slots":8,"highest_id":"0000000000000000"}*348d0fb2\n',
  bindRequest: "00000008 svc.bind 0123456789abcdef*b9f19b5f\n",
  bindResponse: '00000008 {"ok":true,"store":"0123456789abcdef","state":"bound"}*10bdf71d\n',
  putRequest: "00000005 p 0000000000000001 00000000 352441c2 YWJj*5ca3bfdd\n",
  putResponse:
    '00000005 {"ok":true,"store":"0123456789abcdef","op":"0000000000000001","state":"staging","offset":3}*7ed9e192\n',
  resultRequest: "00000009 svc.result 0000000000000001*ed2ef9eb\n",
  resultResponse:
    '00000009 {"ok":true,"store":"0123456789abcdef","op":"0000000000000001","kind":"schedule","state":"aborted","reason":"aborted","offset":3,"size":3,"sha256":"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","workbook":null,"version":"a3","built_fw":"test","applied":false}*69341aa2\n',
  exitRequest: "00000003 svc.exit*b4c015f2\n",
  exitResponse: '00000003 {"ok":true,"store":"0123456789abcdef","state":"exit"}*5cc36d7d\n',
  activeRequest: "0000000c svc.active*48648ba4\n",
  activeNull: '0000000c {"ok":true,"store":"0123456789abcdef","active":null}*5a689237\n',
  activeStaging:
    '0000000d {"ok":true,"store":"0123456789abcdef","active":{"op":"0000000000000001","kind":"schedule","state":"staging"}}*14455baf\n',
  notBound: '0000000e {"ok":false,"store":"0123456789abcdef","reason":"not_bound"}*c14a3047\n',
};

describe("encodeServiceFrame", () => {
  it.each([
    [1, "svc.version", FIXTURES.versionRequest],
    [8, "svc.bind 0123456789abcdef", FIXTURES.bindRequest],
    [5, "p 0000000000000001 00000000 352441c2 YWJj", FIXTURES.putRequest],
    [9, "svc.result 0000000000000001", FIXTURES.resultRequest],
    [3, "svc.exit", FIXTURES.exitRequest],
    [0x0c, "svc.active", FIXTURES.activeRequest],
  ])("frames correlation %d %s as the contract's bytes", (correlation, body, line) => {
    expect(encodeServiceFrame(correlation, body)).toBe(line);
  });

  it("refuses correlation zero, which only the unit's notices use", () => {
    expect(encodeServiceFrame(0, "svc.version")).toBeNull();
  });

  it("refuses a body that is not printable ASCII or a line past 248 bytes", () => {
    expect(encodeServiceFrame(1, "svc.bind\t0123")).toBeNull();
    expect(encodeServiceFrame(1, `p ${"A".repeat(240)}`)).toBeNull();
  });
});

const RESPONSES: [keyof typeof FIXTURES, number][] = [
  ["versionResponse", 1],
  ["bindResponse", 8],
  ["putResponse", 5],
  ["resultResponse", 9],
  ["exitResponse", 3],
  ["activeNull", 0x0c],
  ["activeStaging", 0x0d],
  ["notBound", 0x0e],
];

describe("decodeServiceFrame", () => {
  it.each(RESPONSES)("reads the contract's %s", (name, correlation) => {
    const decoded = decodeServiceFrame(FIXTURES[name]);

    expect(decoded).toMatchObject({ kind: "frame", correlation });
  });

  it("reads the body of a response after its CRC passes", () => {
    expect(decodeServiceFrame(FIXTURES.notBound)).toEqual({
      kind: "frame",
      correlation: 0x0e,
      body: { ok: false, store: "0123456789abcdef", reason: "not_bound" },
    });
  });

  it("takes a whole plain console line for the console, and nothing less", () => {
    expect(decodeServiceFrame("ambyte> \r\n")).toEqual({ kind: "plain" });
    expect(decodeServiceFrame("Unrecognized command\n")).toEqual({ kind: "plain" });
    expect(decodeServiceFrame(`ambyte> ${FIXTURES.exitResponse}`).kind).toBe("invalid");
  });

  it("rejects a damaged checksum without reading the JSON", () => {
    const damaged = FIXTURES.exitResponse.replace("5cc36d7d", "5cc36d7e");

    expect(decodeServiceFrame(damaged)).toEqual({ kind: "invalid", problem: "checksum" });
  });

  it("rejects CRLF, which the service never sends", () => {
    const crlf = FIXTURES.exitResponse.replace(/\n$/, "\r\n");

    expect(decodeServiceFrame(crlf)).toEqual({ kind: "invalid", problem: "frame boundary" });
  });

  it("rejects a response without the ok and store envelope", () => {
    const body = '{"state":"exit"}';
    const prefix = `00000003 ${body}`;
    const line = `${prefix}*${crc32(prefix).toString(16).padStart(8, "0")}\n`;

    expect(decodeServiceFrame(line)).toEqual({ kind: "invalid", problem: "envelope" });
  });
});
