import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AmbyteConsole } from "./ambyte-console.ts";
import type { AmbyteConsoleOptions, AmbyteTruth } from "./ambyte-console.ts";

const TRUTH: AmbyteTruth = {
  mac: "02:00:00:00:00:01",
  store: "0123456789abcdef",
  rtcEpoch: 1_798_000_000,
};

const PROMPT = "ambyte> ";
const FAILURE_MARK = "Command returned non-zero error code: 0x1 (ERROR)\r\n";

/** The contract's exact codec fixtures with its injected store. */
const VERSION_REQUEST = "00000001 svc.version*e97c2d53\n";
const VERSION_RESPONSE =
  '00000001 {"ok":true,"store":"0123456789abcdef","service":1,"actions":["svc.version","svc.bind","svc.result","svc.stats","schedule.begin","p","schedule.commit","svc.abort","svc.wifi.join","svc.wifi.status","svc.exit","svc.active","svc.sensors","svc.sensors.read"],"max_line":248,"chunk":144,"result_slots":8,"highest_id":"0000000000000000"}*348d0fb2\n';
const BIND_REQUEST = "00000008 svc.bind 0123456789abcdef*b9f19b5f\n";
const BIND_RESPONSE = '00000008 {"ok":true,"store":"0123456789abcdef","state":"bound"}*10bdf71d\n';
const ACTIVE_REQUEST = "0000000c svc.active*48648ba4\n";
const ACTIVE_RESPONSE = '0000000c {"ok":true,"store":"0123456789abcdef","active":null}*5a689237\n';
const EXIT_REQUEST = "00000003 svc.exit*b4c015f2\n";
const EXIT_RESPONSE = '00000003 {"ok":true,"store":"0123456789abcdef","state":"exit"}*5cc36d7d\n';
const READY =
  /^0{8} \{"ok":true,"store":"0123456789abcdef","service":1,"state":"ready"\}\*[0-9a-f]{8}\n$/;

function unit(options: AmbyteConsoleOptions = {}) {
  return new AmbyteConsole("ambyte", TRUTH, options);
}

/** Everything the unit prints in reply, whenever it prints it. */
function answer(console: AmbyteConsole, text: string): string {
  return console
    .receive(text)
    .map((segment) => segment.text)
    .join("");
}

/** A unit that has entered the service, its ready frame already read. */
function inService() {
  const ambyte = unit();
  expect(answer(ambyte, "svc\n")).toMatch(/^svc\r\n0{8} /);
  return ambyte;
}

describe("AmbyteConsole", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("echoes a line and prompts again, and a CRLF's LF is an empty line with its own prompt", () => {
    const ambyte = unit();

    expect(answer(ambyte, "\r\n")).toBe(`\r\n${PROMPT}\r\n${PROMPT}`);
    expect(answer(ambyte, "hello\r\n")).toBe(
      `hello\r\nUnrecognized command\r\n${PROMPT}\r\n${PROMPT}`,
    );
  });

  it("waits for the line ending before it answers", () => {
    const ambyte = unit();

    expect(answer(ambyte, "ident")).toBe("");
    expect(answer(ambyte, "ity\n")).toMatch(/^identity\r\n\r\r\n\{/);
  });

  it("answers identity with one contract v1 JSON line between its separators, then the budget log", () => {
    const reply = answer(unit(), "identity\n");
    const [, json = ""] =
      /^identity\r\n\r\r\n(\{.*\})\r\r\nI \(\d+\) identity: budget .*\r\n/.exec(reply) ?? [];

    expect(JSON.parse(json)).toEqual({
      mac: "02:00:00:00:00:01",
      thing_name: "ambyte_02:00:00:00:00:01",
      fw: "2.10.0",
      contract: 1,
      schedule: { source: "NONE", sha256: null, workbookVersionId: null, script_version: null },
      capabilities: [
        "identity",
        "cfg.get",
        "cfg.set",
        "reboot",
        "schedule.status",
        "schedule.release",
        "schedule.begin",
        "schedule.put",
        "schedule.commit",
        "schedule.abort",
        "svc",
        "sensors",
      ],
    });
    expect(reply.endsWith(PROMPT)).toBe(true);
  });

  it("refuses identity with arguments through its usage line and the non-zero marker", () => {
    expect(answer(unit(), "identity unexpected\n")).toBe(
      `identity unexpected\r\nUsage: identity\r\r\n${FAILURE_MARK}${PROMPT}`,
    );
  });

  it("sets the RTC from epoch seconds and reads it back in UTC", () => {
    const ambyte = unit();

    expect(answer(ambyte, "rtc set 1798002000\n")).toBe(
      `rtc set 1798002000\r\nRTC set; RTC: 2026-12-23 05:00:00 (1798002000)\r\r\n${PROMPT}`,
    );
    expect(ambyte.stored.rtcEpoch).toBe(1_798_002_000);
  });

  it("sets the RTC from a UTC date and time", () => {
    const ambyte = unit();

    expect(answer(ambyte, "rtc set 2027-01-01 00:00:00\n")).toContain(
      "RTC set; RTC: 2027-01-01 00:00:00 (1798761600)\r\r\n",
    );
  });

  it("refuses an invalid epoch without touching the clock", () => {
    const ambyte = unit();

    expect(answer(ambyte, "rtc set soon\n")).toBe(
      `rtc set soon\r\nrtc set: invalid epoch 'soon'\r\r\n${FAILURE_MARK}${PROMPT}`,
    );
    expect(ambyte.stored.rtcEpoch).toBe(TRUTH.rtcEpoch);
  });

  it("fails every set on an RTC chip that does not answer", () => {
    const ambyte = unit({ rtcFault: "ESP_ERR_TIMEOUT" });

    expect(answer(ambyte, "rtc set 1798002000\n")).toBe(
      `rtc set 1798002000\r\nrtc set failed: ESP_ERR_TIMEOUT\r\r\n${FAILURE_MARK}${PROMPT}`,
    );
    expect(ambyte.stored.rtcEpoch).toBe(TRUTH.rtcEpoch);
  });

  it("keeps a frame sent outside the service out of the console and says mode_required", () => {
    const reply = answer(unit(), VERSION_REQUEST);

    expect(reply).toMatch(
      /^\r\n0{8} \{"ok":false,"store":"0123456789abcdef","reason":"mode_required"\}\*[0-9a-f]{8}\nambyte> $/,
    );
    expect(reply).not.toContain("svc.version");
  });

  it("enters the service with svc and answers the contract's fixtures byte for byte", () => {
    const ambyte = unit();

    const entry = answer(ambyte, "svc\n");
    expect(entry.startsWith("svc\r\n")).toBe(true);
    expect(entry.slice("svc\r\n".length)).toMatch(READY);
    expect(answer(ambyte, VERSION_REQUEST)).toBe(VERSION_RESPONSE);
    expect(answer(ambyte, BIND_REQUEST)).toBe(BIND_RESPONSE);
    expect(answer(ambyte, ACTIVE_REQUEST)).toBe(ACTIVE_RESPONSE);
    expect(answer(ambyte, EXIT_REQUEST)).toBe(`${EXIT_RESPONSE}${PROMPT}`);
    expect(ambyte.stored.isInService).toBe(false);
  });

  it("answers a bind to another store with store_changed", () => {
    const ambyte = inService();

    const reply = answer(ambyte, frameOf(2, "svc.bind ffffffffffffffff"));

    expect(reply).toMatch(
      /^00000002 \{"ok":false,"store":"0123456789abcdef","reason":"store_changed"\}\*/,
    );
  });

  it("answers an action it does not have with a correlated unsupported", () => {
    const reply = answer(inService(), frameOf(4, "svc.nothing"));

    expect(reply).toMatch(
      /^00000004 \{"ok":false,"store":"0123456789abcdef","reason":"unsupported"\}\*/,
    );
  });

  it("answers a damaged CRC and a CR with correlation-zero errors", () => {
    const ambyte = inService();

    expect(answer(ambyte, EXIT_REQUEST.replace("b4c015f2", "b4c015f3"))).toMatch(
      /^0{8} \{"ok":false,"store":"0123456789abcdef","reason":"bad_crc"\}\*/,
    );
    expect(answer(ambyte, EXIT_REQUEST.replace("\n", "\r\n"))).toMatch(
      /^0{8} \{"ok":false,"store":"0123456789abcdef","reason":"bad_frame"\}\*/,
    );
    expect(ambyte.stored.isInService).toBe(true);
  });

  it("refuses a line longer than the service's bound", () => {
    const reply = answer(inService(), `00000005 p ${"A".repeat(260)}\n`);

    expect(reply).toMatch(/"reason":"line_too_long"/);
  });

  it("knows neither identity nor the service on an image older than the contract", () => {
    const ambyte = unit({ image: "pre-identity" });

    expect(answer(ambyte, "identity\n")).toBe(`identity\r\nUnrecognized command\r\n${PROMPT}`);
    expect(answer(ambyte, VERSION_REQUEST)).toBe(
      `${VERSION_REQUEST.slice(0, -1)}\r\nUnrecognized command\r\n${PROMPT}`,
    );
  });

  it("advertises no svc capability on an image before the service", () => {
    const ambyte = unit({ image: "pre-service" });

    expect(answer(ambyte, "identity\n")).not.toContain('"svc"');
    expect(answer(ambyte, "svc\n")).toBe(`svc\r\nUnrecognized command\r\n${PROMPT}`);
  });

  it("echoes the discovery probe on an image before the service, which has no frame filter", () => {
    const reply = answer(unit({ image: "pre-service" }), VERSION_REQUEST);

    expect(reply).toBe(`${VERSION_REQUEST.slice(0, -1)}\r\nUnrecognized command\r\n${PROMPT}`);
  });

  it("fails loudly on a command it does not simulate rather than guess", () => {
    expect(() => answer(unit(), "cfg get device_name\n")).toThrow("does not answer");
    expect(() => answer(inService(), frameOf(6, "svc.stats"))).toThrow("does not answer");
  });
});

/** A request frame by the contract's rule: IEEE CRC-32 over everything before the star. */
function frameOf(correlation: number, body: string): string {
  const prefix = `${correlation.toString(16).padStart(8, "0")} ${body}`;
  let crc = 0xffffffff;
  for (const byte of new TextEncoder().encode(prefix)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return `${prefix}*${((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, "0")}\n`;
}
