import { describe, it, expect, vi, afterEach } from "vitest";

import { AmbitDriver } from "../driver/ambit/driver.ts";
import { AmbyteDriver } from "../driver/ambyte/driver.ts";
import { GenericCommandConnector } from "../driver/generic/command-connector.ts";
import { GenericDeviceDriver } from "../driver/generic/driver.ts";
import { MiniParDriver } from "../driver/minipar/driver.ts";
import { MultispeqDriver } from "../driver/multispeq/driver.ts";
import type { ITransportAdapter } from "../transport/interface.ts";
import {
  createConnectorForFamily,
  identifyDevice,
  readSerialOverInfo,
  readsSerialOnIdentify,
} from "./identify-device.ts";

const HELLO = "hello\r\n";
const INFO = '{"command":"INFO"}\n';

const MINIPAR_SERIAL_REQUEST = '[{"label":"hello"}]\n';
const MINIPAR_SERIAL_REPLY =
  '{"device_name":"MiniPAR","device_version":"1.1","device_id":"A4:CF:12:6B:3E:01","device_battery":"NaN","device_firmware":1.05,"sample":[{"protocol_id":"NaN","set":[{"device":"MiniPAR","version":"1.1"}]}]}7A1E3AA1\n';

const MULTISPEQ_DEVICE_INFO =
  '{"device_name":"MultispeQ","device_version":"2","device_id":"aa:bb:cc:dd","device_battery":87,"device_firmware":"2.311"}CAFEBABE\n';

type MockTransport = ITransportAdapter & {
  simulateData: (data: string) => void;
  sent: string[];
};

/**
 * Mock transport with the concrete adapters' single-callback replace
 * semantics. `onSend` can reply asynchronously (setTimeout 0) per payload.
 */
function createMockTransport(
  onSend?: (payload: string, reply: (data: string) => void) => void,
): MockTransport {
  let dataCallback: ((data: string) => void) | undefined;
  const sent: string[] = [];

  return {
    sent,
    isConnected: vi.fn().mockReturnValue(true),
    send: vi.fn((payload: string) => {
      sent.push(payload);
      onSend?.(payload, (data) => {
        setTimeout(() => dataCallback?.(data), 0);
      });
      return Promise.resolve();
    }),
    onDataReceived: vi.fn((cb: (data: string) => void) => {
      dataCallback = cb;
    }),
    onStatusChanged: vi.fn(),
    disconnect: vi.fn().mockResolvedValue(undefined),
    simulateData(data: string) {
      dataCallback?.(data);
    },
  };
}

const GENERIC_INFO = {
  device_name: "WeatherBox",
  device_type: "sensor",
  device_id: "wb-01",
  firmware_version: "1.2.3",
};

/** An onSend handler answering the INFO probe with a success envelope. */
const infoReply =
  (data: Record<string, unknown>) => (payload: string, reply: (d: string) => void) => {
    if (payload === INFO) reply(JSON.stringify({ status: "success", data }) + "\n");
  };

const PIECE_BYTES = 8;
const PIECE_GAP_MS = 2;
const WRITE_PAUSE_MS = 20;

/**
 * Delivers each firmware write in 8-byte pieces, the way a USB or UART read
 * splits a reply, with a pause longer than a piece's gap between writes.
 */
function replyInPieces(reply: (data: string) => void, writes: string[]): void {
  let atMs = 0;

  writes.forEach((write, index) => {
    if (index > 0) atMs += WRITE_PAUSE_MS;

    for (let start = 0; start < write.length; start += PIECE_BYTES) {
      const piece = write.slice(start, start + PIECE_BYTES);
      atMs += PIECE_GAP_MS;
      setTimeout(() => reply(piece), atMs);
    }
  });
}

describe("identifyDevice", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("identifies a MultispeQ from the hello probe, enriches via device_info, and hands the transport over", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) reply("MultispeQ Ready\n");
      if (payload === "device_info\r\n") reply(MULTISPEQ_DEVICE_INFO);
      if (payload === "temp\r\n") reply('{"t":21}ABCD1234\n');
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 100 });

    expect(identified.family).toBe("multispeq");
    expect(identified.connector).toBeInstanceOf(MultispeqDriver);
    expect(identified.info.family).toBe("multispeq");
    expect(identified.info.name).toBe("MultispeQ");
    expect(identified.info.deviceId).toBe("aa:bb:cc:dd");
    expect(identified.info.firmwareVersion).toBe("2.311");
    expect(identified.info.batteryPercent).toBe(87);
    expect(identified.info.raw.helloReply).toBe("MultispeQ Ready");

    // execute() round-trips through the driver framing on the same transport.
    const result = await identified.connector.execute("temp");
    expect(transport.sent).toContain("temp\r\n");
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ t: 21 });
    expect(result.checksum).toBe("ABCD1234");
  });

  describe("on a line that loses part of a hello", () => {
    /** Answers each hello in turn; a null in a reply is where the line breaks and reads on. */
    function damagedLine(replies: (string | null)[][]) {
      let loseData: () => void = () => undefined;
      const hellos = [...replies];
      const transport = createMockTransport((payload, reply) => {
        const wake = payload === "hello\n" ? ["NEW AmbitV003 Ready\n"] : [];
        const parts = payload === HELLO ? (hellos.shift() ?? []) : wake;
        for (const part of parts) {
          if (part === null) setTimeout(() => loseData(), 0);
          else reply(part);
        }
      });
      transport.onDataLost = (callback) => {
        loseData = callback;
      };
      return transport;
    }

    it("asks again once and takes the version of the whole reply", async () => {
      const transport = damagedLine([
        ["NEW AmbitV003 Ready FW:1.", null, "0\n"],
        ["NEW AmbitV003 Ready FW:1.4.0\n"],
      ]);

      const { family, info } = await identifyDevice(transport, { probeTimeoutMs: 20 });

      expect(family).toBe("ambit");
      expect(info.firmwareVersion).toBe("1.4.0");
      expect(transport.sent.filter((line) => line === HELLO)).toHaveLength(2);
    });

    it("names neither a family nor a version when the second reply is damaged too", async () => {
      const damaged = ["NEW AmbitV003 Ready FW:1.", null, "0\n"];
      const transport = damagedLine([damaged, damaged]);

      const { family, info } = await identifyDevice(transport, { probeTimeoutMs: 20 });

      expect(family).toBe("generic");
      expect(info.firmwareVersion).toBeUndefined();
      expect(transport.sent.filter((line) => line === HELLO)).toHaveLength(2);
    });

    it("takes a whole reply that follows damage to the unit's startup output", async () => {
      const transport = createMockTransport((payload, reply) => {
        if (payload === HELLO || payload === "hello\n") reply("NEW AmbitV003 Ready FW:1.4.0\n");
      });
      transport.onDataLost = (callback) => {
        setTimeout(callback, 0);
      };

      const { info } = await identifyDevice(transport, { probeTimeoutMs: 20, settleMs: 10 });

      expect(info.firmwareVersion).toBe("1.4.0");
      expect(transport.sent.filter((line) => line === HELLO)).toHaveLength(1);
    });
  });

  it("classifies older firmware's 'Instrument Ready' as multispeq", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) reply("Instrument Ready\n");
      if (payload === "device_info\r\n") reply(MULTISPEQ_DEVICE_INFO);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 100 });

    expect(identified.family).toBe("multispeq");
    expect(identified.connector).toBeInstanceOf(MultispeqDriver);
  });

  it("classifies a MultispeQ hello that arrives in pieces from its whole line", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) replyInPieces(reply, ["MultispeQ", " Ready\n"]);
      if (payload === "device_info\r\n") reply(MULTISPEQ_DEVICE_INFO);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 500 });

    expect(identified.family).toBe("multispeq");
    expect(identified.connector).toBeInstanceOf(MultispeqDriver);
    expect(identified.info.firmwareVersion).toBe("2.311");
    expect(identified.info.raw.helloReply).toBe("MultispeQ Ready");
  });

  it("classifies the miniPAR JSON hello (no trailing newline) as minipar", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) reply('{"device":"MiniPAR","version":"1.1"}');
      if (payload === "hello\n") reply("MiniPAR,1.1,1.04\n");
      if (payload === "get_name\n") reply("Bench PAR 2\n");
      if (payload === MINIPAR_SERIAL_REQUEST) {
        reply(MINIPAR_SERIAL_REPLY.replace('"device_id":"A4:CF:12:6B:3E:01",', ""));
      }
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 50 });

    expect(identified.family).toBe("minipar");
    expect(identified.connector).toBeInstanceOf(MiniParDriver);
    expect(identified.info.name).toBe("Bench PAR 2");
    expect(identified.info.firmwareVersion).toBe("1.04");
    expect(identified.info.deviceId).toBeUndefined();
  });

  it("prefers the name key of a JSON hello and keeps it through enrichment", async () => {
    const jsonHello = '{"device":"MiniPAR","version":"1.1","name":"Roof PAR"}';
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) reply(jsonHello);
      if (payload === "hello\n") reply(jsonHello + "\n");
      if (payload === "get_name\n") reply("NoName\n");
      if (payload === MINIPAR_SERIAL_REQUEST) reply("error:unknown_command\r\n");
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 50 });

    expect(identified.family).toBe("minipar");
    expect(identified.info.name).toBe("Roof PAR");
    expect(identified.info.firmwareVersion).toBe("1.1");
    expect(identified.info.deviceId).toBeUndefined();
  });

  it("classifies the miniPAR CSV hello as minipar with the firmware column", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) reply("MiniPAR,1.1,1.04");
      if (payload === "hello\n") reply("MiniPAR,1.1,1.04\n");
      if (payload === "get_name\n") reply("NoName\n");
      if (payload === MINIPAR_SERIAL_REQUEST) reply(MINIPAR_SERIAL_REPLY);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 50 });

    expect(identified.family).toBe("minipar");
    expect(identified.info.name).toBe("MiniPAR");
    expect(identified.info.firmwareVersion).toBe("1.04");
    expect(identified.info.deviceId).toBe("A4:CF:12:6B:3E:01");
    expect(transport.sent).not.toContain("reboot\n");
  });

  it("classifies a miniPAR CSV hello that arrives in pieces", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) replyInPieces(reply, ["MiniPAR,1.1,1.05", "\r\n"]);
      if (payload === "hello\n") reply("MiniPAR,1.1,1.05\r\n");
      if (payload === "get_name\n") reply("NoName\n");
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 500 });

    expect(identified.family).toBe("minipar");
    expect(identified.connector).toBeInstanceOf(MiniParDriver);
    expect(identified.info.name).toBe("MiniPAR");
    expect(identified.info.firmwareVersion).toBe("1.05");
  });

  it("classifies the Ambit '<name> Ready' hello as ambit and enriches through the AmbitDriver", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO || payload === "hello\n") reply("NEW Name Here Ready\n");
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 50 });

    expect(identified.family).toBe("ambit");
    expect(identified.connector).toBeInstanceOf(AmbitDriver);
    expect(identified.info.family).toBe("ambit");
    expect(identified.info.name).toBeUndefined();
    expect(identified.info.firmwareVersion).toBeUndefined();
    expect(identified.info.raw.helloReply).toBe("NEW Name Here Ready");
  });

  it("classifies shipping Ambit firmware that appends its build after the Ready sentinel", async () => {
    // Verbatim hello from an Ambit on 1.1.4-3-g2a76435-dirty. The sentinel used
    // to be anchored to end-of-line, so this real reply fell through to the raw
    // fallback and the device reported as generic rather than ambit.
    const realHello = "NEW AmbitV003 Ready FW:1.1.4-3-g2a76435-dirty\n";
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO || payload === "hello\n") reply(realHello);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 50 });

    expect(identified.family).toBe("ambit");
    expect(identified.connector).toBeInstanceOf(AmbitDriver);
    expect(identified.info.family).toBe("ambit");
    // The name is firmware placeholder text, never a device name.
    expect(identified.info.name).toBeUndefined();
    // The numeric core of the build is the version; the dirty suffix stays in the raw line.
    expect(identified.info.firmwareVersion).toBe("1.1.4");
    expect(identified.info.firmwareBuild).toBe("1.1.4-3-g2a76435-dirty");
    expect(identified.info.raw.helloReply).toBe("NEW AmbitV003 Ready FW:1.1.4-3-g2a76435-dirty");
  });

  it("keeps the Ambit firmware version when the hello pauses before it", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO || payload === "hello\n")
        replyInPieces(reply, ["NEW AmbitV003 Ready FW:", "1.4.0\r\n"]);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 500 });

    expect(identified.family).toBe("ambit");
    expect(identified.connector).toBeInstanceOf(AmbitDriver);
    expect(identified.info.firmwareVersion).toBe("1.4.0");
  });

  it("keeps the numeric core of an Ambit build when the hello pauses before it", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO || payload === "hello\n")
        replyInPieces(reply, ["NEW AmbitV003 Ready FW:", "1.1.4-3-g2a76435-dirty\r\n"]);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 500 });

    expect(identified.family).toBe("ambit");
    expect(identified.connector).toBeInstanceOf(AmbitDriver);
    expect(identified.info.firmwareVersion).toBe("1.1.4");
  });

  it.each([
    "I (5321) app_main: Persistence layer ready (internal store)",
    "I (4102) cmd_router: command router ready (status_topic=experiment/status)",
    "I (4870) ota_update: OTA module ready (shared maintenance worker)",
  ])(
    "never takes an ESP-IDF log line saying ready for the Ambit Ready sentinel: %s",
    async (line) => {
      const transport = createMockTransport((payload, reply) => {
        if (payload === HELLO) reply(`${line}\r\n`);
      });

      const identified = await identifyDevice(transport, { probeTimeoutMs: 30, helloRetries: 0 });

      expect(identified.family).toBe("generic");
      expect(identified.connector).toBeInstanceOf(GenericCommandConnector);
      expect(identified.info.name).toBeUndefined();
      expect(transport.sent).toEqual([HELLO, INFO]);
    },
  );

  it("never takes an ESP-IDF log line naming a MultispeQ topic for a MultispeQ", async () => {
    const line =
      "I (4102) cmd_router: command router ready (status_topic=experiment/data_ingest/v1/665b6b18-3cfe-4d0a-85c7-3e84fa2f7834/multispeq/v1.0/AMBYTE_A4CF126B3E01/status)";
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) reply(`${line}\r\n`);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 30, helloRetries: 0 });

    expect(identified.family).toBe("generic");
    expect(identified.connector).toBeInstanceOf(GenericCommandConnector);
    expect(identified.info.name).toBeUndefined();
    expect(transport.sent).toEqual([HELLO, INFO]);
  });

  // Brackets open no JSON: the seeded Ambit's name stays in the line it came in.
  it("classifies an Ambit whose name carries brackets and spaces", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO || payload === "hello\n") reply("NEW [Seed] Ambit 1 Ready FW:1.1.4\n");
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 50 });

    expect(identified.family).toBe("ambit");
    expect(identified.info.firmwareVersion).toBe("1.1.4");
    expect(identified.info.raw.helloReply).toBe("NEW [Seed] Ambit 1 Ready FW:1.1.4");
  });

  it.each(["ESP-ROM:esp32c3-api1-20210207\r\n", "\r\n", "BAD COMMAND\r\n"])(
    "identifies an Ambit when a separate startup chunk precedes hello: %j",
    async (startup) => {
      vi.useFakeTimers();
      const hello = "NEW AmbitV003 Ready FW:1.1.4-3-g2a76435-dirty\r\n";
      const transport = createMockTransport((payload, reply) => {
        if (payload === HELLO || payload === "hello\n") {
          reply(startup);
          setTimeout(() => reply(hello), 10);
        }
        // Older Ambit firmware has no INFO response.
      });

      const promise = identifyDevice(transport, { probeTimeoutMs: 50 });
      await vi.advanceTimersByTimeAsync(1000);
      const identified = await promise;

      expect(identified.family).toBe("ambit");
      expect(identified.connector).toBeInstanceOf(AmbitDriver);
      expect(identified.info.firmwareVersion).toBe("1.1.4");
      expect(transport.sent).not.toContain(INFO);
    },
  );

  it("retries hello after an Ambit wake reply without a family signature", async () => {
    vi.useFakeTimers();
    let helloCount = 0;
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) {
        reply(++helloCount === 1 ? "BAD COMMAND\r\n" : "NEW AmbitV003 Ready FW:1.1.4\r\n");
      }
      if (payload === "hello\n") reply("NEW AmbitV003 Ready FW:1.1.4\r\n");
    });

    const promise = identifyDevice(transport, { probeTimeoutMs: 50 });
    await vi.advanceTimersByTimeAsync(1000);
    const identified = await promise;

    expect(identified.family).toBe("ambit");
    expect(transport.sent.filter((payload) => payload === HELLO)).toHaveLength(2);
    expect(transport.sent).not.toContain(INFO);
  });

  it("drains a port-open boot and identifies the Ambit once its console is up", async () => {
    // Bench timing (fw 1.4.0): ROM banner, BOOT after Serial.begin + 250 ms, hello answered ~0.9 s after reset.
    vi.useFakeTimers();
    const readyHello = "NEW AD89 Ready FW:1.4.0-rc.1\r\n";
    const bootedAt = Date.now();
    const transport = createMockTransport((payload, reply) => {
      if (payload.startsWith("hello") && Date.now() - bootedAt >= 900) reply(readyHello);
    });

    const promise = identifyDevice(transport, { probeTimeoutMs: 2000 });
    transport.simulateData("ESP-ROM:esp32c3-api1-20210207\r\nBuild:Feb  7 2021\r\n");
    setTimeout(
      () => transport.simulateData("rst:0x1 (POWERON),boot:0xc (SPI_FAST_FLASH_BOOT)\r\n"),
      20,
    );
    setTimeout(() => transport.simulateData("entry 0x403ce000\r\n"), 40);
    setTimeout(() => transport.simulateData("BOOT\r\n312045\r\n"), 300);
    await vi.advanceTimersByTimeAsync(5000);
    const identified = await promise;

    expect(identified.family).toBe("ambit");
    expect(identified.connector).toBeInstanceOf(AmbitDriver);
    expect(identified.info.firmwareVersion).toBe("1.4.0");
    expect(identified.info.raw.helloReply).toBe("NEW AD89 Ready FW:1.4.0-rc.1");
    expect(transport.sent.filter((payload) => payload === HELLO)).toHaveLength(2);
    expect(transport.sent).not.toContain(INFO);
  });

  it("does not let a buffered boot log's 'ready' classify an INFO-only device as an Ambit", async () => {
    vi.useFakeTimers();
    const transport = createMockTransport(infoReply(GENERIC_INFO));

    const promise = identifyDevice(transport, { probeTimeoutMs: 30 });
    transport.simulateData("I (812) app: sensors ready\r\n");
    await vi.advanceTimersByTimeAsync(10_000);
    const identified = await promise;

    expect(identified.family).toBe("generic");
    expect(identified.connector).toBeInstanceOf(GenericDeviceDriver);
  });

  it("probes within the settle cap when a device never stops logging", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    let firstHelloAt: number | undefined;
    const chatter = setInterval(() => transport.simulateData("I (1) tick\r\n"), 50);
    const transport = createMockTransport((payload, reply) => {
      if (payload === "device_info\r\n") reply(MULTISPEQ_DEVICE_INFO);
      if (payload !== HELLO) return;
      firstHelloAt ??= Date.now() - start;
      clearInterval(chatter);
      reply("MultispeQ Ready\n");
    });

    const promise = identifyDevice(transport, { probeTimeoutMs: 100 });
    await vi.advanceTimersByTimeAsync(3000);
    const identified = await promise;

    expect(identified.family).toBe("multispeq");
    expect(firstHelloAt).toBeLessThanOrEqual(1000);
  });

  it("classifies a JSON hello by its device key case-insensitively, capturing name and version", async () => {
    const jsonHello = '{"device":"Ambit","version":"2.0","name":"Greenhouse A"}\nAmbit Ready\n';
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO || payload === "hello\n") reply(jsonHello);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 50 });

    expect(identified.family).toBe("ambit");
    expect(identified.connector).toBeInstanceOf(AmbitDriver);
    expect(identified.info.name).toBe("Greenhouse A");
    expect(identified.info.firmwareVersion).toBe("2.0");
  });

  it("keeps a self-declared unknown device (CO2Dot) off the AmbitDriver and on the raw fallback", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO)
        reply('{"device":"CO2Dot","version":"0.4","name":"Bench CO2"}\nCO2Dot Ready\n');
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 30 });

    expect(identified.family).toBe("generic");
    expect(identified.connector).toBeInstanceOf(GenericCommandConnector);
    expect(identified.info.name).toBe("Bench CO2");
    expect(identified.info.firmwareVersion).toBe("0.4");
    // The Ready line alone must not classify it as ambit; INFO was still tried.
    expect(transport.sent).toContain(INFO);
  });

  it("restricts Ambyte to commands whether declared in hello or INFO, independent of display name", async () => {
    const hello = createMockTransport((payload, reply) => {
      if (payload === HELLO) reply('{"device":"AmByte","name":"Bench"}\n');
    });
    const info = createMockTransport(infoReply({ ...GENERIC_INFO, device_type: "Ambyte" }));
    for (const transport of [hello, info]) {
      const { info } = await identifyDevice(transport, { probeTimeoutMs: 30 });
      expect(info).toMatchObject({ family: "generic", commandsOnly: true });
    }
    const renamed = createMockTransport(infoReply({ ...GENERIC_INFO, device_name: "Ambyte" }));
    expect((await identifyDevice(renamed, { probeTimeoutMs: 30 })).info.commandsOnly).toBeFalsy();
  });

  it("falls through to the INFO probe and picks the generic driver", async () => {
    const transport = createMockTransport(infoReply(GENERIC_INFO));

    const identified = await identifyDevice(transport, { probeTimeoutMs: 30 });

    expect(identified.family).toBe("generic");
    expect(identified.connector).toBeInstanceOf(GenericDeviceDriver);
    expect(identified.info.name).toBe("WeatherBox");
    expect(identified.info.deviceId).toBe("wb-01");
    expect(identified.info.firmwareVersion).toBe("1.2.3");
    expect(identified.info.raw).toMatchObject(GENERIC_INFO);
    // Default retry: hello went out twice before INFO; the generic driver's
    // initialize() then re-probes INFO, so the mock answered it twice.
    expect(transport.sent.filter((p) => p === HELLO)).toHaveLength(2);
    expect(transport.sent.filter((p) => p === INFO)).toHaveLength(2);
  });

  it("maps INFO device_type onto the family case-insensitively", async () => {
    const answerInfo = infoReply({ ...GENERIC_INFO, device_type: "Ambit" });
    const transport = createMockTransport((payload, reply) => {
      answerInfo(payload, reply);
      if (payload === "hello\n") reply("NEW WeatherBox Ready\n");
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 30 });

    expect(identified.family).toBe("ambit");
    expect(identified.info.family).toBe("ambit");
    expect(identified.connector).toBeInstanceOf(AmbitDriver);
  });

  it("falls back to the raw GenericCommandConnector on total silence without throwing", async () => {
    vi.useFakeTimers();
    const transport = createMockTransport();

    const promise = identifyDevice(transport);
    // Default budgets: settle (150), hello (2000), hello retry (2000), INFO (2000).
    await vi.advanceTimersByTimeAsync(150);
    for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(2000);

    const identified = await promise;

    expect(identified.family).toBe("generic");
    expect(identified.connector).toBeInstanceOf(GenericCommandConnector);
    expect(identified.info).toEqual({ family: "generic", raw: {} });
    expect(transport.disconnect).not.toHaveBeenCalled();
  });

  it("ignores unclassifiable hello noise and moves on to the INFO probe", async () => {
    const answerInfo = infoReply(GENERIC_INFO);
    const transport = createMockTransport((payload, reply) => {
      // Boot garbage matches no signature and never completes the hello probe
      if (payload === HELLO) reply("$$boot-garbage");
      answerInfo(payload, reply);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 30, helloRetries: 0 });

    // Were the accumulator not reset, the garbage would corrupt the INFO line.
    expect(identified.family).toBe("generic");
    expect(identified.connector).toBeInstanceOf(GenericDeviceDriver);
  });

  it("sends nothing when assumeFamily is given; transport send errors propagate", async () => {
    const transport = createMockTransport();

    const identified = await identifyDevice(transport, { assumeFamily: "multispeq" });

    expect(transport.send).not.toHaveBeenCalled();
    expect(identified.family).toBe("multispeq");
    expect(identified.connector).toBeInstanceOf(MultispeqDriver);
    expect(identified.info).toEqual({ family: "multispeq", raw: {} });
    // The connector still took over the transport
    expect(transport.onDataReceived).toHaveBeenCalled();

    vi.mocked(transport.send).mockRejectedValue(new Error("port closed"));
    await expect(identifyDevice(transport)).rejects.toThrow("port closed");
    expect(transport.disconnect).not.toHaveBeenCalled();
  });

  it("retries a silent hello before giving up on multispeq", async () => {
    let helloCount = 0;
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) {
        helloCount++;
        // Silent first attempt; answers from the retry onwards.
        if (helloCount >= 2) reply("Instrument Ready\n");
      }
      if (payload === "device_info\r\n") reply(MULTISPEQ_DEVICE_INFO);
    });

    const identified = await identifyDevice(transport, { probeTimeoutMs: 30 });

    expect(identified.family).toBe("multispeq");
    expect(transport.sent[0]).toBe(HELLO);
    expect(transport.sent[1]).toBe(HELLO);
    expect(identified.info.batteryPercent).toBe(87);
  });
});

const AMBYTE_PROMPT = "ambyte> ";
const AMBYTE_IDENTITY =
  '{"mac":"02:00:00:00:00:01","thing_name":"ambyte_02:00:00:00:00:01","fw":"2.6.0-a3","contract":1,"schedule":{"source":"NONE","sha256":null,"workbookVersionId":null,"script_version":null},"capabilities":["identity","svc"]}';

/**
 * An Ambyte console: the echo, the console's answer, then the prompt. Hello is not a console
 * command, and an empty line is answered with a fresh prompt.
 */
function ambyteConsole(helloChunks: string[]) {
  return createMockTransport((payload, reply) => {
    if (payload === HELLO) helloChunks.forEach((chunk) => reply(chunk));
    if (payload === INFO) reply(`{"command":"INFO"}\r\nUnrecognized command\r\n${AMBYTE_PROMPT}`);
    if (payload === "\r\n") reply(`\r\n${AMBYTE_PROMPT}`);
    if (payload === "identity\r\n") {
      reply(`identity\r\n\r\r\n${AMBYTE_IDENTITY}\r\r\n${AMBYTE_PROMPT}`);
    }
  });
}

describe("identifyDevice with recogniseAmbyte", () => {
  it("recognises an Ambyte by its prompt and reads MAC and firmware through identity", async () => {
    const transport = ambyteConsole([`hello\r\nUnrecognized command\r\n${AMBYTE_PROMPT}`]);

    const identified = await identifyDevice(transport, {
      probeTimeoutMs: 50,
      recogniseAmbyte: true,
    });

    expect(identified.family).toBe("ambyte");
    expect(identified.connector).toBeInstanceOf(AmbyteDriver);
    expect(identified.info).toMatchObject({
      family: "ambyte",
      deviceId: "02:00:00:00:00:01",
      firmwareVersion: "2.6.0-a3",
      commandsOnly: true,
    });
    expect(transport.sent).not.toContain(INFO);
  });

  it("finds the prompt in the INFO reply when both hellos got only their echo", async () => {
    const transport = ambyteConsole(["hello\r\n"]);

    const identified = await identifyDevice(transport, {
      probeTimeoutMs: 50,
      recogniseAmbyte: true,
    });

    expect(identified.family).toBe("ambyte");
    expect(transport.sent.slice(0, 3)).toEqual([HELLO, HELLO, INFO]);
  });

  it("leaves the same unit on the raw fallback for a caller that does not ask", async () => {
    const transport = ambyteConsole([`hello\r\nUnrecognized command\r\n${AMBYTE_PROMPT}`]);

    const identified = await identifyDevice(transport, { probeTimeoutMs: 50 });

    expect(identified.family).toBe("generic");
    expect(identified.connector).toBeInstanceOf(GenericCommandConnector);
    expect(identified.info.commandsOnly).toBeUndefined();
    expect(transport.sent).not.toContain("identity\r\n");
  });

  it.each([
    {
      family: "multispeq",
      connector: MultispeqDriver,
      replies: { [HELLO]: "MultispeQ Ready\n", "device_info\r\n": MULTISPEQ_DEVICE_INFO },
    },
    {
      family: "minipar",
      connector: MiniParDriver,
      replies: {
        [HELLO]: "MiniPAR,1.1,1.04",
        "hello\n": "MiniPAR,1.1,1.04\n",
        "get_name\n": "NoName\n",
      },
    },
    {
      family: "ambit",
      connector: AmbitDriver,
      replies: { [HELLO]: "NEW Name Here Ready\n", "hello\n": "NEW Name Here Ready\n" },
    },
  ])("still recognises $family by its own hello", async ({ family, connector, replies }) => {
    const answers: Partial<Record<string, string>> = replies;
    const transport = createMockTransport((payload, reply) => {
      const answer = answers[payload];
      if (answer !== undefined) reply(answer);
    });

    const identified = await identifyDevice(transport, {
      probeTimeoutMs: 50,
      recogniseAmbyte: true,
    });

    expect(identified.family).toBe(family);
    expect(identified.connector).toBeInstanceOf(connector);
    expect(identified.info.commandsOnly).toBeUndefined();
  });

  it("keeps a JSON line naming Ambyte on the generic path, limited to commands", async () => {
    const transport = createMockTransport((payload, reply) => {
      if (payload === HELLO) reply('{"device":"AmByte","name":"Bench"}\n');
    });

    const identified = await identifyDevice(transport, {
      probeTimeoutMs: 30,
      recogniseAmbyte: true,
    });

    expect(identified.connector).not.toBeInstanceOf(AmbyteDriver);
    expect(identified.info).toMatchObject({ family: "generic", commandsOnly: true });
  });
});

describe("createConnectorForFamily", () => {
  it("builds the concrete connector per family and stamps it with that family", () => {
    expect(createConnectorForFamily("multispeq")).toBeInstanceOf(MultispeqDriver);
    expect(createConnectorForFamily("ambit")).toBeInstanceOf(AmbitDriver);
    expect(createConnectorForFamily("minipar")).toBeInstanceOf(MiniParDriver);
    expect(createConnectorForFamily("ambyte")).toBeInstanceOf(AmbyteDriver);
    const generic = createConnectorForFamily("generic");
    expect(generic).toBeInstanceOf(GenericDeviceDriver);
    expect(generic).not.toBeInstanceOf(GenericCommandConnector);
    for (const family of ["multispeq", "ambit", "minipar", "ambyte", "generic"] as const) {
      expect(createConnectorForFamily(family).family).toBe(family);
    }
  });
});

describe("readSerialOverInfo", () => {
  // What Ambit firmware 1.3.0 and later prints for INFO (`cmd_INFO` in src/frontend_json.cpp,
  // routed by `handle_command` in lib/openjii_proto): one bare line, no frame token.
  const AMBIT_INFO_REPLY =
    '{"status":"success","data":{"device_name":"AmbitV003","device_type":"ambit","device_id":"34:85:18:AB:CD:EF","firmware_version":"1.3.0"}}\n';
  // Before 1.3.0 the same line fell into the envelope writer: an empty set and the frame token.
  const PRE_1_3_REPLY =
    '{"device_name":"AmbitV003","device_version":"1","device_battery":0,"device_firmware":"1.2.0","sample":[{"protocol_id":"NaN","set":[]}]}7A1E3AA1\n';

  async function ambitOnPort(infoReply: string) {
    const transport = createMockTransport((payload, reply) => {
      if (payload.startsWith("hello")) reply("NEW AmbitV003 Ready\r\n");
      if (payload.startsWith('{"command":"INFO"}')) reply(infoReply);
    });
    const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 });
    await driver.initialize(transport);
    transport.sent.length = 0;
    return { driver, transport };
  }

  it("asks an Ambit for its serial and reads INFO's device_id", async () => {
    const { driver, transport } = await ambitOnPort(AMBIT_INFO_REPLY);

    await expect(readSerialOverInfo(driver, "ambit")).resolves.toBe("34:85:18:AB:CD:EF");
    expect(transport.sent).toEqual(['{"command":"INFO"}\n']);
  });

  it("gets no serial from firmware older than 1.3.0, which answers with an empty envelope", async () => {
    const { driver } = await ambitOnPort(PRE_1_3_REPLY);

    await expect(readSerialOverInfo(driver, "ambit")).resolves.toBeUndefined();
  });

  it("gets no serial from a unit that refuses INFO", async () => {
    const { driver } = await ambitOnPort(
      '{"status":"error","error":"unknown_command","command":"INFO"}\n',
    );

    await expect(readSerialOverInfo(driver, "ambit")).resolves.toBeUndefined();
  });

  it("does not ask a family that cannot answer INFO", async () => {
    const { driver, transport } = await ambitOnPort(AMBIT_INFO_REPLY);

    await expect(readSerialOverInfo(driver, "minipar")).resolves.toBeUndefined();
    expect(transport.sent).toEqual([]);
  });
});

describe("readsSerialOnIdentify", () => {
  it("names the MiniPAR, whose driver reads its serial while identifying it", () => {
    expect(readsSerialOnIdentify("minipar")).toBe(true);
  });

  it.each(["ambit", "multispeq", "generic"] as const)("leaves out %s", (family) => {
    expect(readsSerialOnIdentify(family)).toBe(false);
  });
});
