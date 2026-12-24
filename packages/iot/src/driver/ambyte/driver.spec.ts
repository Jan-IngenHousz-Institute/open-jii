import { describe, expect, it, vi } from "vitest";

import type { MockTransport } from "../testing/mock-transport.ts";
import { createMockTransport } from "../testing/mock-transport.ts";
import { AmbyteDriver } from "./driver.ts";
import { AmbyteRefusal, AmbyteTransportError, AmbyteUnknownOutcome } from "./errors.ts";
import { crc32 } from "./service-frame.ts";
import type { AmbyteServiceSession } from "./service-session.ts";

const PROMPT = "ambyte> ";
const STORE = "0123456789abcdef";

/** The contract's illustrative `identity` response, on one physical line. */
const IDENTITY_JSON =
  '{"mac":"02:00:00:00:00:01","thing_name":"ambyte_02:00:00:00:00:01","fw":"2.6.0-a3","contract":1,"schedule":{"source":"NONE","sha256":null,"workbookVersionId":null,"script_version":null},"capabilities":["identity","cfg.get","cfg.set","reboot","schedule.status","schedule.release","schedule.begin","schedule.put","schedule.commit","schedule.abort","svc"]}';
const IDENTITY_LOG =
  "I (5123) identity: budget internal_free=81234 internal_largest=40960 internal_min=70000 cli_stack_min=4096\r\n";
const FAILURE_MARK = "Command returned non-zero error code: 0x1 (ERROR)\r\n";

/** The contract's exact service fixtures. */
const VERSION_PROBE = "00000001 svc.version*e97c2d53\n";
const VERSION_RESPONSE =
  '00000001 {"ok":true,"store":"0123456789abcdef","service":1,"actions":["svc.version","svc.bind","svc.result","svc.stats","schedule.begin","p","schedule.commit","svc.abort","svc.wifi.join","svc.wifi.status","svc.exit","svc.active","svc.sensors","svc.sensors.read"],"max_line":248,"chunk":144,"result_slots":8,"highest_id":"0000000000000000"}*348d0fb2\n';
const EXIT_REQUEST = "00000003 svc.exit*b4c015f2\n";
const EXIT_RESPONSE = '00000003 {"ok":true,"store":"0123456789abcdef","state":"exit"}*5cc36d7d\n';

const VERSION_BODY = VERSION_RESPONSE.slice(9, VERSION_RESPONSE.lastIndexOf("*"));
const BOUND_BODY = `{"ok":true,"store":"${STORE}","state":"bound"}`;

/** A frame as the unit sends it, correlation zero included, by the rule the codec spec pins. */
function frame(correlation: number, body: string): string {
  const prefix = `${correlation.toString(16).padStart(8, "0")} ${body}`;
  return `${prefix}*${crc32(prefix).toString(16).padStart(8, "0")}\n`;
}

/** What the console prints for a command: the echo, the output, the prompt, then the LF's prompt. */
function consoleReply(line: string, output: string): string[] {
  return [`${line}\r\n${output}${PROMPT}`, `\r\n${PROMPT}`];
}

/** `status` as firmware 1a7d35d prints it (components/CLI/CLI.c), around the line under test. */
function statusOutput(wifiLine: string): string {
  return [
    "CLI status:",
    " - BME280 ready: yes",
    " - RTC ready: yes",
    " - RTC (UTC): 2026-12-23 04:26:40 (1798000000)",
    " - RTC local: 2026-12-23 05:26:40 (UTC+01:00)",
    wifiLine,
    " - MAC: 02:00:00:00:00:01",
    " - DB: online",
    "   events: 12 total, 0 pending sync, next id 13",
    " - SD card: mounted (archive/logs/AMBIT OTA only)",
    " - Power: Vbat 4.11 V, Vin 5.02 V, Vsys 4.90 V, Iin 180 mA, Icharge 0 mA",
    "   source: external, charge: charged, publish gate: OPEN",
  ]
    .map((line) => `${line}\r\r\n`)
    .join("");
}

type Script = (payload: string) => string | string[] | undefined;

/** Answers each payload with its chunks, one task apart, as a USB console delivers them. */
function scriptedTransport(script: Script): MockTransport {
  const transport = createMockTransport();
  vi.mocked(transport.send).mockImplementation((payload: string) => {
    const reply = script(payload);
    const chunks = reply === undefined ? [] : Array.isArray(reply) ? reply : [reply];
    chunks.forEach((chunk, index) => {
      setTimeout(() => transport.simulateData(chunk), index + 1);
    });
    return Promise.resolve();
  });
  return transport;
}

/** A unit whose console is up: an empty line is answered with a fresh prompt. */
function consoleUnit(commands: Record<string, string[] | string>): MockTransport {
  return scriptedTransport((payload) =>
    payload === "\r\n" ? `\r\n${PROMPT}` : commands[payload.replace(/\r\n$/, "")],
  );
}

function fastDriver(): AmbyteDriver {
  return new AmbyteDriver({
    timeoutMs: 200,
    serviceTimeoutMs: 200,
    consoleReadyTimeoutMs: 300,
    nudgeIntervalMs: 50,
    settleMs: 5,
  });
}

async function connected(transport: MockTransport): Promise<AmbyteDriver> {
  const driver = fastDriver();
  await driver.initialize(transport);
  return driver;
}

function sentPayloads(transport: MockTransport): string[] {
  return vi.mocked(transport.send).mock.calls.map(([payload]) => payload);
}

describe("AmbyteDriver", () => {
  it("nudges with empty lines until the prompt shows and speaks for the ambyte family", async () => {
    let nudges = 0;
    const transport = scriptedTransport((payload) => {
      if (payload !== "\r\n") return undefined;
      nudges += 1;
      return nudges < 3 ? "I (900) boot: still starting\r\n" : `\r\n${PROMPT}`;
    });

    const driver = await connected(transport);

    expect(driver.family).toBe("ambyte");
    expect(sentPayloads(transport)).toEqual(["\r\n", "\r\n", "\r\n"]);
  });

  // The driver waits for a quiet line before it asks; only the reply after that counts.
  it("counts a break in the line against the reply it hit, and not against log output before", async () => {
    const transport = consoleUnit({
      identity: consoleReply("identity", `\r\r\n${IDENTITY_JSON}\r\r\n`),
    });
    const driver = await connected(transport);

    const afterLog = driver.identity();
    transport.simulateDataLoss();
    await expect(afterLog).resolves.toMatchObject({ firmware: "2.6.0-a3" });

    const broken = driver.identity();
    vi.mocked(transport.send).mockImplementationOnce(() => {
      setTimeout(() => {
        transport.simulateDataLoss();
        transport.simulateData(consoleReply("identity", `\r\r\n${IDENTITY_JSON}\r\r\n`).join(""));
      }, 0);
      return Promise.resolve();
    });
    await expect(broken).rejects.toEqual(
      new AmbyteTransportError("The serial line lost data during the reply"),
    );
  });

  it("reads identity from its JSON line past the echo, the log line and the prompt", async () => {
    const transport = consoleUnit({
      identity: consoleReply("identity", `\r\r\n${IDENTITY_JSON}\r\r\n${IDENTITY_LOG}`),
    });
    const driver = await connected(transport);

    const identity = await driver.identity();

    expect(identity).toEqual({
      mac: "02:00:00:00:00:01",
      thingName: "ambyte_02:00:00:00:00:01",
      firmware: "2.6.0-a3",
      contract: 1,
      schedule: { source: "NONE", sha256: null, workbookVersionId: null, scriptVersion: null },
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
      ],
      storage: null,
    });
    expect(sentPayloads(transport)).toContain("identity\r\n");
  });

  it("reads the storage formats an image declares", async () => {
    const declared =
      '"contract":1,"signed":true,"storage":{"readable":[1],"written":1,"fallback":1}';
    const transport = consoleUnit({
      identity: consoleReply(
        "identity",
        `\r\r\n${IDENTITY_JSON.replace('"contract":1', declared)}\r\r\n`,
      ),
    });
    const driver = await connected(transport);

    await expect(driver.identity()).resolves.toMatchObject({
      storage: { readable: [1], written: 1, fallback: 1 },
    });
  });

  it.each([
    '{"readable":[],"written":1,"fallback":1}',
    '{"readable":[1],"written":"1","fallback":1}',
    '{"readable":[1],"written":1}',
  ])("refuses an identity whose storage declaration it cannot read: %s", async (storage) => {
    const damaged = IDENTITY_JSON.replace('"contract":1', `"contract":1,"storage":${storage}`);
    const transport = consoleUnit({
      identity: consoleReply("identity", `\r\r\n${damaged}\r\r\n`),
    });
    const driver = await connected(transport);

    await expect(driver.identity()).rejects.toThrow();
  });

  it("skips a damaged JSON line rather than repairing it", async () => {
    const damaged = `I (77) x: ${IDENTITY_JSON}`;
    const transport = consoleUnit({
      identity: consoleReply("identity", `\r\r\n${damaged}\r\r\n${IDENTITY_JSON}\r\r\n`),
    });
    const driver = await connected(transport);

    await expect(driver.identity()).resolves.toMatchObject({ mac: "02:00:00:00:00:01" });
  });

  it("refuses identity on an image older than the contract, as unsupported", async () => {
    const transport = consoleUnit({
      identity: consoleReply("identity", "Unrecognized command\r\n"),
    });
    const driver = await connected(transport);

    const refusal = await driver.identity().catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(AmbyteRefusal);
    expect(refusal).toMatchObject({ command: "identity", reason: "unsupported" });
  });

  it("reports an identity handler that returns non-zero as a refusal in the unit's words", async () => {
    const transport = consoleUnit({
      identity: consoleReply(
        "identity",
        "identity: response exceeds buffer\r\r\nCommand returned non-zero error code: 0x1 (ERROR)\r\n",
      ),
    });
    const driver = await connected(transport);

    const refusal = await driver.identity().catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(AmbyteRefusal);
    expect(refusal).toMatchObject({
      command: "identity",
      reason: "failed",
      unitMessage: "identity: response exceeds buffer",
    });
  });

  it("fails closed on an identity contract it does not speak", async () => {
    const transport = consoleUnit({
      identity: consoleReply(
        "identity",
        `\r\r\n${IDENTITY_JSON.replace('"contract":1', '"contract":2')}\r\r\n`,
      ),
    });
    const driver = await connected(transport);

    await expect(driver.identity()).rejects.toBeInstanceOf(AmbyteTransportError);
  });

  it("sets the clock with rtc set and returns the unit's own readback", async () => {
    const transport = consoleUnit({
      "rtc set 1798000000": consoleReply(
        "rtc set 1798000000",
        "RTC set; RTC: 2026-12-23 04:26:40 (1798000000)\r\r\n",
      ),
    });
    const driver = await connected(transport);

    const reading = await driver.setClock(1_798_000_000);

    expect(reading).toEqual({ epochSeconds: 1_798_000_000, utc: "2026-12-23 04:26:40" });
    expect(sentPayloads(transport)).toContain("rtc set 1798000000\r\n");
  });

  it("reports a unit whose RTC refuses the set as a refusal in the unit's words", async () => {
    const transport = consoleUnit({
      "rtc set 1798000000": consoleReply(
        "rtc set 1798000000",
        `rtc set failed: ESP_ERR_TIMEOUT\r\r\n${FAILURE_MARK}`,
      ),
    });
    const driver = await connected(transport);

    const refusal = await driver.setClock(1_798_000_000).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(AmbyteRefusal);
    expect(refusal).not.toBeInstanceOf(AmbyteTransportError);
    expect(refusal).toMatchObject({
      command: "rtc set",
      reason: "failed",
      unitMessage: "rtc set failed: ESP_ERR_TIMEOUT",
    });
  });

  it("reports a set whose readback failed as a refusal, since the unit returned non-zero", async () => {
    const transport = consoleUnit({
      "rtc set 1798000000": consoleReply(
        "rtc set 1798000000",
        `RTC set; RTC read error: ESP_ERR_TIMEOUT\r\r\n${FAILURE_MARK}`,
      ),
    });
    const driver = await connected(transport);

    await expect(driver.setClock(1_798_000_000)).rejects.toMatchObject({
      name: "AmbyteRefusal",
      reason: "failed",
      unitMessage: "RTC set; RTC read error: ESP_ERR_TIMEOUT",
    });
  });

  it("reports a confirmation it cannot read as a transport failure, not a set", async () => {
    const transport = consoleUnit({
      "rtc set 1798000000": consoleReply(
        "rtc set 1798000000",
        "RTC set; RTC: 2026-12-23 04:2\r\r\n",
      ),
    });
    const driver = await connected(transport);

    await expect(driver.setClock(1_798_000_000)).rejects.toBeInstanceOf(AmbyteTransportError);
  });

  it("reports an image without rtc as a refusal too", async () => {
    const transport = consoleUnit({
      "rtc set 1798000000": consoleReply("rtc set 1798000000", "Unrecognized command\r\n"),
    });
    const driver = await connected(transport);

    await expect(driver.setClock(1_798_000_000)).rejects.toMatchObject({
      name: "AmbyteRefusal",
      reason: "unsupported",
    });
  });

  it("reports silence after rtc set as a transport failure, not a refusal", async () => {
    const driver = await connected(consoleUnit({}));

    const failure = await driver.setClock(1_798_000_000).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AmbyteTransportError);
    expect(failure).not.toBeInstanceOf(AmbyteRefusal);
  });

  it.each([
    ["connected", "yes", { connected: true, provisioned: true }],
    ["disconnected", "yes", { connected: false, provisioned: true }],
    ["disconnected", "no", { connected: false, provisioned: false }],
  ])("reads a status that says Wi-Fi %s, provisioned %s", async (link, provisioned, reading) => {
    const driver = await connected(
      consoleUnit({
        status: consoleReply(
          "status",
          statusOutput(` - Wi-Fi: ${link} (provisioned: ${provisioned})`),
        ),
      }),
    );

    await expect(driver.wifi()).resolves.toEqual(reading);
  });

  it("reads nothing from a status whose Wi-Fi line is missing or cut by a log line", async () => {
    const cut =
      " - Wi-Fi: connI (31877) wifi_manager: Got IP from AP\r\r\nected (provisioned: yes)";
    const withoutLine = await connected(
      consoleUnit({ status: consoleReply("status", "CLI status:\r\r\n - DB: offline\r\r\n") }),
    );
    const withCutLine = await connected(
      consoleUnit({ status: consoleReply("status", statusOutput(cut)) }),
    );

    await expect(withoutLine.wifi()).resolves.toBeNull();
    await expect(withCutLine.wifi()).resolves.toBeNull();
  });

  it("reports an image without status as a refusal, and silence as a transport failure", async () => {
    vi.useFakeTimers();
    try {
      const unsupported = connected(
        consoleUnit({ status: consoleReply("status", "Unrecognized command\r\n") }),
      ).then((driver) => driver.wifi().catch((error: unknown) => error));
      const silent = connected(consoleUnit({})).then((driver) =>
        driver.wifi().catch((error: unknown) => error),
      );
      await vi.advanceTimersByTimeAsync(11_000);

      expect(await unsupported).toMatchObject({
        name: "AmbyteRefusal",
        command: "status",
        reason: "unsupported",
      });
      expect(await silent).toBeInstanceOf(AmbyteTransportError);
    } finally {
      vi.useRealTimers();
    }
  });

  it("checks the epoch before anything is sent", async () => {
    const transport = consoleUnit({});
    const driver = await connected(transport);
    const before = sentPayloads(transport).length;

    expect(() => driver.setClock(1.5)).toThrow(RangeError);
    expect(() => driver.setClock(-1)).toThrow(RangeError);
    expect(sentPayloads(transport)).toHaveLength(before);
  });

  it("enters service from the console by discovery, svc, version and bind, byte for byte", async () => {
    const transport = consoleUnit({});
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      const replies: Partial<Record<string, string[]>> = {
        "\r\n": [`\r\n${PROMPT}`],
        [VERSION_PROBE]: [
          "\r\n",
          frame(0, `{"ok":false,"store":"${STORE}","reason":"mode_required"}`),
          PROMPT,
        ],
        "svc\n": [
          "svc\r\n",
          frame(0, `{"ok":true,"store":"${STORE}","service":1,"state":"ready"}`),
        ],
        [frame(2, "svc.version")]: [frame(2, VERSION_BODY)],
        [frame(3, `svc.bind ${STORE}`)]: [frame(3, BOUND_BODY)],
        [frame(4, "svc.exit")]: [frame(4, `{"ok":true,"store":"${STORE}","state":"exit"}`)],
      };
      (replies[payload] ?? []).forEach((chunk, index) => {
        setTimeout(() => transport.simulateData(chunk), index + 1);
      });
      return Promise.resolve();
    });
    const driver = await connected(transport);

    const session = await driver.enterService();
    expect(session.isActive).toBe(true);
    expect(session.serviceVersion).toMatchObject({ store: STORE, highestId: "0000000000000000" });
    await session.exit();

    expect(session.isActive).toBe(false);
    expect(sentPayloads(transport).slice(1)).toEqual([
      VERSION_PROBE,
      "svc\n",
      frame(2, "svc.version"),
      frame(3, `svc.bind ${STORE}`),
      frame(4, "svc.exit"),
    ]);
  });

  it("gives up on entry when the store changes between the ready frame and the version", async () => {
    const transport = consoleUnit({});
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      const replies: Partial<Record<string, string[]>> = {
        "\r\n": [`\r\n${PROMPT}`],
        [VERSION_PROBE]: [
          "\r\n",
          frame(0, `{"ok":false,"store":"${STORE}","reason":"mode_required"}`),
          PROMPT,
        ],
        "svc\n": [
          "svc\r\n",
          frame(0, '{"ok":true,"store":"fedcba9876543210","service":1,"state":"ready"}'),
        ],
        [frame(2, "svc.version")]: [frame(2, VERSION_BODY)],
      };
      (replies[payload] ?? []).forEach((chunk, index) => {
        setTimeout(() => transport.simulateData(chunk), index + 1);
      });
      return Promise.resolve();
    });
    const driver = await connected(transport);

    await expect(driver.enterService()).rejects.toBeInstanceOf(AmbyteTransportError);
    expect(sentPayloads(transport)).not.toContain(frame(3, `svc.bind ${STORE}`));
  });

  it("binds a unit already in service with the contract's own version and exit frames", async () => {
    const transport = consoleUnit({});
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      const replies: Partial<Record<string, string>> = {
        "\r\n": `\r\n${PROMPT}`,
        [VERSION_PROBE]: VERSION_RESPONSE,
        [frame(2, `svc.bind ${STORE}`)]: frame(2, BOUND_BODY),
        [EXIT_REQUEST]: EXIT_RESPONSE,
      };
      const reply = replies[payload];
      if (reply !== undefined) setTimeout(() => transport.simulateData(reply), 1);
      return Promise.resolve();
    });
    const driver = await connected(transport);

    const session = await driver.enterService();
    await session.exit();

    expect(sentPayloads(transport).slice(1)).toEqual([
      VERSION_PROBE,
      frame(2, `svc.bind ${STORE}`),
      EXIT_REQUEST,
    ]);
  });

  it("refuses the service on an image that echoes the probe and does not know it", async () => {
    const transport = consoleUnit({});
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      const reply =
        payload === "\r\n"
          ? `\r\n${PROMPT}`
          : payload === VERSION_PROBE
            ? `${VERSION_PROBE.slice(0, -1)}\r\nUnrecognized command\r\n${PROMPT}`
            : undefined;
      if (reply !== undefined) setTimeout(() => transport.simulateData(reply), 1);
      return Promise.resolve();
    });
    const driver = await connected(transport);

    await expect(driver.enterService()).rejects.toMatchObject({
      name: "AmbyteRefusal",
      command: "svc.version",
      reason: "unsupported",
    });
  });

  /** A unit already in service whose bind answers with `bindReply`. */
  function boundUnit(bindReply: string): MockTransport {
    const transport = consoleUnit({});
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      const replies: Partial<Record<string, string>> = {
        "\r\n": `\r\n${PROMPT}`,
        [VERSION_PROBE]: VERSION_RESPONSE,
        [frame(2, `svc.bind ${STORE}`)]: bindReply,
      };
      const reply = replies[payload];
      if (reply !== undefined) setTimeout(() => transport.simulateData(reply), 1);
      return Promise.resolve();
    });
    return transport;
  }

  it.each(["busy", "corrupt_store"])(
    "reports the service reason %s as a refusal",
    async (reason) => {
      const transport = boundUnit(frame(2, `{"ok":false,"store":"${STORE}","reason":"${reason}"}`));
      const driver = await connected(transport);

      const refusal = await driver.enterService().catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(AmbyteRefusal);
      expect(refusal).toMatchObject({ command: `svc.bind ${STORE}`, reason });
    },
  );

  it("does not trust a reason the contract does not name", async () => {
    const transport = boundUnit(frame(2, `{"ok":false,"store":"${STORE}","reason":"hunter2"}`));
    const driver = await connected(transport);

    await expect(driver.enterService()).rejects.toBeInstanceOf(AmbyteTransportError);
  });

  it("treats a damaged checksum as a transport failure", async () => {
    const damaged = frame(2, BOUND_BODY).replace(/\*[0-9a-f]{8}\n$/, "*00000000\n");
    const driver = await connected(boundUnit(damaged));

    await expect(driver.enterService()).rejects.toBeInstanceOf(AmbyteTransportError);
  });

  it("treats a session notice in place of the answer as a transport failure", async () => {
    const notice = frame(0, `{"ok":false,"store":"${STORE}","reason":"session_timeout"}`);
    const driver = await connected(boundUnit(notice));

    await expect(driver.enterService()).rejects.toBeInstanceOf(AmbyteTransportError);
  });

  /** A bound session whose next `svc.active` is answered with `reply`. */
  async function sessionAnswering(reply: string): Promise<AmbyteServiceSession> {
    const transport = boundUnit(frame(2, BOUND_BODY));
    const driver = await connected(transport);
    const session = await driver.enterService();
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      if (payload === frame(3, "svc.active")) setTimeout(() => transport.simulateData(reply), 1);
      return Promise.resolve();
    });
    return session;
  }

  const ACTIVE = {
    body: "svc.active",
    read: (response: Record<string, unknown>) => response.active,
  };

  it.each([
    ["store_changed", frame(3, `{"ok":false,"store":"${STORE}","reason":"store_changed"}`)],
    [
      "an answer from another store",
      frame(3, '{"ok":true,"store":"fedcba9876543210","active":null}'),
    ],
  ])("reports %s as an unknown outcome and ends the session", async (_case, reply) => {
    const session = await sessionAnswering(reply);

    const outcome = await session.request(ACTIVE).catch((error: unknown) => error);

    expect(outcome).toBeInstanceOf(AmbyteUnknownOutcome);
    expect(outcome).not.toBeInstanceOf(AmbyteRefusal);
    expect(outcome).toMatchObject({ command: "svc.active" });
    expect(session.isActive).toBe(false);
  });

  it("reports not_bound as a transport failure and ends the session", async () => {
    const session = await sessionAnswering(
      frame(3, `{"ok":false,"store":"${STORE}","reason":"not_bound"}`),
    );

    await expect(session.request(ACTIVE)).rejects.toBeInstanceOf(AmbyteTransportError);
    expect(session.isActive).toBe(false);
  });

  it("ends the session when the plain console answers in its place", async () => {
    const session = await sessionAnswering("Unrecognized command\r\n");

    await expect(session.request(ACTIVE)).rejects.toBeInstanceOf(AmbyteTransportError);
    expect(session.isActive).toBe(false);
  });

  it("keeps the console closed while a service session is open", async () => {
    const driver = await connected(boundUnit(frame(2, BOUND_BODY)));
    await driver.enterService();

    await expect(driver.identity()).rejects.toThrow("service mode");
  });

  it("walks a unit stranded in service back to its console before reporting it ready", async () => {
    let isInService = true;
    const transport = consoleUnit({});
    vi.mocked(transport.send).mockImplementation((payload: string) => {
      const replies: Partial<Record<string, string>> = {
        [VERSION_PROBE]: VERSION_RESPONSE,
        [frame(2, `svc.bind ${STORE}`)]: frame(2, BOUND_BODY),
        [EXIT_REQUEST]: EXIT_RESPONSE,
      };
      if (payload === EXIT_REQUEST) isInService = false;
      const nudgeReply = isInService
        ? frame(0, `{"ok":false,"store":"${STORE}","reason":"bad_frame"}`)
        : `\r\n${PROMPT}`;
      const reply = payload === "\r\n" ? nudgeReply : replies[payload];
      if (reply !== undefined) setTimeout(() => transport.simulateData(reply), 1);
      return Promise.resolve();
    });

    await connected(transport);

    expect(sentPayloads(transport)).toEqual([
      "\r\n",
      VERSION_PROBE,
      frame(2, `svc.bind ${STORE}`),
      EXIT_REQUEST,
      "\r\n",
    ]);
  });

  it("runs a text command and returns what the unit printed of its own", async () => {
    const transport = consoleUnit({
      "cfg get device_name": consoleReply("cfg get device_name", "device_name = A2_Bench\r\r\n"),
    });
    const driver = await connected(transport);

    const result = await driver.execute("cfg get device_name");

    expect(result).toEqual({ success: true, data: "device_name = A2_Bench" });
  });

  it("refuses protocol JSON, which the console does not take", async () => {
    const driver = await connected(consoleUnit({}));

    const result = await driver.execute({ command: "INFO" });

    expect(result.success).toBe(false);
  });

  it("reports the MAC and firmware as its device identity", async () => {
    const transport = consoleUnit({
      identity: consoleReply("identity", `\r\r\n${IDENTITY_JSON}\r\r\n`),
    });
    const driver = await connected(transport);

    const identity = await driver.getDeviceIdentity();

    expect(identity).toMatchObject({
      family: "ambyte",
      deviceId: "02:00:00:00:00:01",
      firmwareVersion: "2.6.0-a3",
      storage: null,
      raw: { thing_name: "ambyte_02:00:00:00:00:01" },
    });
  });
});
