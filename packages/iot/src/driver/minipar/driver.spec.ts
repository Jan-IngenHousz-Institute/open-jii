import { describe, it, expect, vi, beforeEach } from "vitest";

import { DEFAULT_MAX_BUFFER_SIZE } from "../driver-base.ts";
import type { MockTransport } from "../testing/mock-transport.ts";
import { createMockTransport } from "../testing/mock-transport.ts";
import { MiniParDriver } from "./driver.ts";

const ENVELOPE = {
  device_name: "MiniPAR",
  device_version: "1.1",
  device_id: "AA:BB:CC:DD:EE:FF",
  device_battery: "NaN",
  device_firmware: 1.04,
  sample: [{ protocol_id: "NaN", set: [{ label: "par", par: 345.61 }] }],
};
const ENVELOPE_WIRE = `${JSON.stringify(ENVELOPE)}7A1E3AA1\n`;

const SERIAL_REQUEST = '[{"label":"hello"}]\n';
/** serial_string_init, JSON-mode hello and serial_string_end, byte for byte. */
const SERIAL_REPLY =
  '{"device_name":"MiniPAR","device_version":"1.1","device_id":"A4:CF:12:6B:3E:01","device_battery":"NaN","device_firmware":1.05,"sample":[{"protocol_id":"NaN","set":[{"device":"MiniPAR","version":"1.1"}]}]}7A1E3AA1\n';
/** The same reply from firmware of May and early June 2026, whose header printed a placeholder. */
const PLACEHOLDER_SERIAL_REPLY =
  '{"device_name":"PAR meter","device_version":"1","device_id":"esp32-c3","device_battery":"NaN","device_firmware":1.001,"sample":[{"protocol_id":"NaN","set":[{"device":"MiniPAR","version":"1.1"}]}]}7A1E3AA1\n';

function tableTransport(table: Partial<Record<string, string | string[]>>): MockTransport {
  const transport = createMockTransport();
  vi.mocked(transport.send).mockImplementation((payload: string) => {
    const reply = table[payload];
    if (reply !== undefined) {
      const chunks = Array.isArray(reply) ? reply : [reply];
      setTimeout(() => {
        for (const chunk of chunks) transport.simulateData(chunk);
      }, 0);
    }
    return Promise.resolve();
  });
  return transport;
}

describe("MiniParDriver", () => {
  let driver: MiniParDriver;

  beforeEach(() => {
    vi.useRealTimers();
    driver = new MiniParDriver({ timeoutMs: 500, protocolTimeoutMs: 500, serialTimeoutMs: 100 });
  });

  it("exposes the minipar family", () => {
    expect(driver.family).toBe("minipar");
  });

  it("discards an oversized receive buffer and emits its size", () => {
    const transport = tableTransport({});
    const overflow = vi.fn();
    driver.on("bufferOverflow", overflow);
    driver.initialize(transport);

    transport.simulateData("x".repeat(DEFAULT_MAX_BUFFER_SIZE + 1));

    expect(overflow).toHaveBeenCalledWith({ discardedBytes: DEFAULT_MAX_BUFFER_SIZE + 1 });
  });

  it("runs LINE commands and returns the reply without its CRLF", async () => {
    driver.initialize(tableTransport({ "par\n": "345.61\r\n" }));

    const result = await driver.execute<string>("par");
    expect(result.success).toBe(true);
    expect(result.data).toBe("345.61");
  });

  it("reads the hello reply up to its CRLF", async () => {
    driver.initialize(tableTransport({ "hello\n": "MiniPAR,1.1,1.05\r\n" }));

    const result = await driver.execute<string>("hello");
    expect(result.success).toBe(true);
    expect(result.data).toBe("MiniPAR,1.1,1.05");
  });

  it("reads a repeated reading whole across the pause between repeats", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.send).mockImplementation(() => {
      setTimeout(() => transport.simulateData("12.34;"), 0);
      setTimeout(() => transport.simulateData("56.78\r\n"), 300);
      return Promise.resolve();
    });
    driver.initialize(transport);

    const result = await driver.execute<string>("par,2");
    expect(result).toEqual({ success: true, data: "12.34;56.78" });
  });

  it("surfaces error:* LINE replies as command errors", async () => {
    driver.initialize(tableTransport({ "spec_set_gain,99\n": "error:invalid_gain\n" }));

    const result = await driver.execute("spec_set_gain,99");
    expect(result.success).toBe(false);
    expect(result.error?.message).toMatch(/error:invalid_gain/);
  });

  it.each([
    ["par_raw", '{"spectrometer":{"error":"not_available"}}', "not_available"],
    [
      "spec",
      '{"spectrometer":{"error":"unsupported_device_at_0x39"}}',
      "unsupported_device_at_0x39",
    ],
    ["par", '{"spectrometer":{"error":"read_failed"}}', "read_failed"],
    [
      "set_spec_coeff,18,1.5",
      '{"spectrometer_coeff":{"error":"channel_out_of_range"}}',
      "channel_out_of_range",
    ],
    [
      "get_spec_coeff,18",
      '{"spectrometer_coeff":{"error":"channel_out_of_range"}}',
      "channel_out_of_range",
    ],
  ])("surfaces the JSON refusal to %s as a command error", async (command, reply, reason) => {
    driver.initialize(tableTransport({ [`${command}\n`]: `${reply}\r\n` }));

    const result = await driver.execute(command);
    expect(result.success).toBe(false);
    expect(result.error?.message).toBe(`MiniPAR replied ${reason}`);
  });

  it("surfaces a repeated reading's JSON refusals as a command error", async () => {
    const refusal = '{"spectrometer":{"error":"not_available"}}';
    driver.initialize(tableTransport({ "par,3\n": `${refusal};${refusal};${refusal}\r\n` }));

    const result = await driver.execute("par,3");
    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("MiniPAR replied not_available");
  });

  it("surfaces a plain-text refusal inside a repeated reading as a command error", async () => {
    driver.initialize(
      tableTransport({
        "spec,3\n": "AS7341,1,2,PAR,12.30;error:read_failed;AS7341,1,2,PAR,12.31\r\n",
      }),
    );

    const result = await driver.execute("spec,3");
    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("MiniPAR replied error:read_failed");
  });

  it("reads past the diagnostic line the firmware prints before a refusal", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.send).mockImplementation(() => {
      setTimeout(
        () =>
          transport.simulateData(
            "[spectrometer-debug] reason=legacy_cmd_retry attempts=21 ack=1 init_ok=0\r\n",
          ),
        0,
      );
      setTimeout(
        () => transport.simulateData('{"spectrometer":{"error":"unsupported_device_at_0x39"}}\r\n'),
        50,
      );
      return Promise.resolve();
    });
    driver.initialize(transport);

    const result = await driver.execute("spec");
    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("MiniPAR replied unsupported_device_at_0x39");
  });

  it("reads past the diagnostic line the firmware prints before a reading", async () => {
    const transport = createMockTransport();
    vi.mocked(transport.send).mockImplementation(() => {
      setTimeout(
        () =>
          transport.simulateData("[as7343-init] CFG20(0xD6) was=0x0 wrote=0x60 readback=0x60\r\n"),
        0,
      );
      setTimeout(() => transport.simulateData("AS7343,1,2,PAR,12.30\r\n"), 50);
      return Promise.resolve();
    });
    driver.initialize(transport);

    const result = await driver.execute<string>("spec");
    expect(result).toEqual({ success: true, data: "AS7343,1,2,PAR,12.30" });
  });

  it("returns a JSON reply without an error as data", async () => {
    const reply = '{"spectrometer_coeff":{"channel":0,"value":1.500000}}';
    driver.initialize(tableTransport({ "set_spec_coeff,0,1.5\n": `${reply}\r\n` }));

    const result = await driver.execute<string>("set_spec_coeff,0,1.5");
    expect(result).toEqual({ success: true, data: reply });
  });

  it("sends a JSON protocol in one write and parses the footer-terminated envelope", async () => {
    const protocol = [{ set: [{ label: "par", protocol_repeats: 3 }] }];
    const transport = tableTransport({
      [`${JSON.stringify(protocol)}\n`]: ENVELOPE_WIRE,
    });
    driver.initialize(transport);

    const result = await driver.execute<typeof ENVELOPE>(protocol);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(ENVELOPE);
    expect(result.checksum).toBe("7A1E3AA1");
    expect(transport.send).toHaveBeenCalledTimes(1);
  });

  it("reassembles an envelope delivered in chunks", async () => {
    const protocol = [{ set: [{ label: "par" }] }];
    const wire = ENVELOPE_WIRE;
    const transport = tableTransport({
      [`${JSON.stringify(protocol)}\n`]: [wire.slice(0, 40), wire.slice(40, 90), wire.slice(90)],
    });
    driver.initialize(transport);

    const result = await driver.execute<typeof ENVELOPE>(protocol);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(ENVELOPE);
  });

  it("keeps inline unknown_command errors inside the parsed envelope", async () => {
    const protocol = [{ set: [{ label: "frobnicate" }] }];
    const withError = {
      ...ENVELOPE,
      sample: [{ protocol_id: "NaN", set: [{ error: "unknown_command" }] }],
    };
    driver.initialize(
      tableTransport({
        [`${JSON.stringify(protocol)}\n`]: `${JSON.stringify(withError)}7A1E3AA1\n`,
      }),
    );

    const result = await driver.execute<typeof withError>(protocol);
    expect(result.success).toBe(true);
    expect(result.data?.sample[0]).toMatchObject({ set: [{ error: "unknown_command" }] });
  });

  it("fails a JSON protocol the firmware refuses on a line, with its reason", async () => {
    const protocol = [{ set: [{ label: "par" }] }];
    driver.initialize(
      tableTransport({ [`${JSON.stringify(protocol)}\n`]: "error:unknown_command\r\n" }),
    );

    const result = await driver.execute(protocol);
    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("MiniPAR replied error:unknown_command");
  });

  it("times out when the device stays silent", async () => {
    driver.initialize(tableTransport({}));

    const result = await driver.execute("par", { timeoutMs: 60 });
    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("Response timeout");
  });

  it("fails a LINE reply that has not reached its CRLF by the timeout", async () => {
    driver.initialize(tableTransport({ "par,20\n": "12.34;56.78;" }));

    const result = await driver.execute("par,20", { timeoutMs: 60 });
    expect(result.success).toBe(false);
    expect(result.error?.message).toBe("Response timeout");
  });

  it("reports a footer-terminated corrupt protocol envelope", async () => {
    const protocol = [{ set: [{ label: "par" }] }];
    driver.initialize(
      tableTransport({
        [`${JSON.stringify(protocol)}\n`]: "not-json7A1E3AA1\n",
      }),
    );

    const result = await driver.execute(protocol, { timeoutMs: 60 });
    expect(result.success).toBe(false);
    expect(result.error?.message).toMatch(/complete measurement envelope/);
  });

  it("getDeviceIdentity prefers the persisted name over the CSV product name", async () => {
    driver.initialize(
      tableTransport({
        "hello\n": "MiniPAR,1.1,1.05\r\n",
        "get_name\n": "Greenhouse PAR 7\r\n",
      }),
    );

    const identity = await driver.getDeviceIdentity();
    expect(identity).toMatchObject({
      family: "minipar",
      name: "Greenhouse PAR 7",
      firmwareVersion: "1.05",
    });
  });

  describe("reading the serial", () => {
    it("reads the eFuse MAC from the header of the envelope a JSON hello answers", async () => {
      const transport = tableTransport({ [SERIAL_REQUEST]: SERIAL_REPLY });
      driver.initialize(transport);

      await expect(driver.readSerial()).resolves.toBe("A4:CF:12:6B:3E:01");
      expect(transport.send).toHaveBeenCalledExactlyOnceWith(SERIAL_REQUEST);
    });

    it("reads a LINE command straight after it, past the envelope's trailing newline", async () => {
      const transport = createMockTransport();
      vi.mocked(transport.send).mockImplementation((payload: string) => {
        if (payload === SERIAL_REQUEST) {
          setTimeout(() => transport.simulateData(SERIAL_REPLY.trimEnd()), 0);
        }
        if (payload === "par\n") {
          setTimeout(() => {
            transport.simulateData("\n");
            transport.simulateData("345.61\r\n");
          }, 0);
        }
        return Promise.resolve();
      });
      driver.initialize(transport);

      await expect(driver.readSerial()).resolves.toBe("A4:CF:12:6B:3E:01");
      await expect(driver.execute<string>("par")).resolves.toEqual({
        success: true,
        data: "345.61",
      });
    });

    it("reports none for firmware that refuses the JSON hello as a LINE command", async () => {
      driver.initialize(
        tableTransport({
          [SERIAL_REQUEST]: "error:unknown_command\r\n",
          "par\n": "345.61\r\n",
        }),
      );

      await expect(driver.readSerial()).resolves.toBeUndefined();
      await expect(driver.execute<string>("par")).resolves.toEqual({
        success: true,
        data: "345.61",
      });
    });

    it("ends the read at once, within its default wait, when the unit refuses the JSON hello", async () => {
      vi.useFakeTimers();
      const patient = new MiniParDriver();
      patient.initialize(tableTransport({ [SERIAL_REQUEST]: "error:unknown_command\r\n" }));
      const read = vi.fn();

      void patient.readSerial().then(read);
      await vi.advanceTimersByTimeAsync(10);

      expect(read).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it("waits its full default for a unit that answers nothing", async () => {
      vi.useFakeTimers();
      const patient = new MiniParDriver();
      patient.initialize(tableTransport({}));
      const read = vi.fn();

      void patient.readSerial().then(read);
      await vi.advanceTimersByTimeAsync(2_999);
      expect(read).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(read).toHaveBeenCalledExactlyOnceWith(undefined);
    });

    it("reports none for an envelope without device_id", async () => {
      const withoutId = SERIAL_REPLY.replace('"device_id":"A4:CF:12:6B:3E:01",', "");
      driver.initialize(tableTransport({ [SERIAL_REQUEST]: withoutId }));

      await expect(driver.readSerial()).resolves.toBeUndefined();
    });

    it("reports none for the placeholder device_id that firmware printed before the eFuse MAC", async () => {
      driver.initialize(tableTransport({ [SERIAL_REQUEST]: PLACEHOLDER_SERIAL_REPLY }));

      await expect(driver.readSerial()).resolves.toBeUndefined();
    });

    it("reads a MAC printed in lower case", async () => {
      const lowerCase = SERIAL_REPLY.replace("A4:CF:12:6B:3E:01", "a4:cf:12:6b:3e:01");
      driver.initialize(tableTransport({ [SERIAL_REQUEST]: lowerCase }));

      await expect(driver.readSerial()).resolves.toBe("a4:cf:12:6b:3e:01");
    });

    it("reports none for a JSON hello answered without the envelope", async () => {
      driver.initialize(
        tableTransport({ [SERIAL_REQUEST]: '{"device":"MiniPAR","version":"1.1"}\r\n' }),
      );

      await expect(driver.readSerial()).resolves.toBeUndefined();
    });

    it("reports none when the unit stays silent", async () => {
      driver.initialize(tableTransport({}));

      await expect(driver.readSerial()).resolves.toBeUndefined();
    });

    it("puts the serial on the identity", async () => {
      driver.initialize(
        tableTransport({
          "hello\n": "MiniPAR,1.1,1.05\r\n",
          "get_name\n": "NoName\r\n",
          [SERIAL_REQUEST]: SERIAL_REPLY,
        }),
      );

      await expect(driver.getDeviceIdentity()).resolves.toMatchObject({
        family: "minipar",
        name: "MiniPAR",
        deviceId: "A4:CF:12:6B:3E:01",
        firmwareVersion: "1.05",
      });
    });

    it("identifies a unit that reports no serial as a MiniPAR without one", async () => {
      driver.initialize(
        tableTransport({
          "hello\n": "MiniPAR,1.1,1.05\r\n",
          "get_name\n": "NoName\r\n",
          [SERIAL_REQUEST]: "error:unknown_command\r\n",
        }),
      );

      const identity = await driver.getDeviceIdentity();
      expect(identity).toMatchObject({
        family: "minipar",
        name: "MiniPAR",
        firmwareVersion: "1.05",
      });
      expect(identity.deviceId).toBeUndefined();
    });
  });

  it("getDeviceIdentity falls back to MiniPAR when the persisted name is NoName", async () => {
    driver.initialize(
      tableTransport({
        "hello\n": "MiniPAR,1.1,1.05\r\n",
        "get_name\n": "NoName\r\n",
      }),
    );

    const identity = await driver.getDeviceIdentity();
    expect(identity.name).toBe("MiniPAR");
  });

  it("reads identity from the JSON hello form when no persisted name is available", async () => {
    driver.initialize(
      tableTransport({
        "hello\n": '{"device":"MiniPAR","version":"2.3"}\n',
        "get_name\n": "\n",
      }),
    );

    const identity = await driver.getDeviceIdentity();
    expect(identity).toMatchObject({
      family: "minipar",
      name: "MiniPAR",
      firmwareVersion: "2.3",
    });
  });

  it("reads the name the unit holds with get_name", async () => {
    driver.initialize(tableTransport({ "get_name\n": "\r\nGreenhouse PAR 7\r\n" }));

    expect(await driver.readName()).toBe("Greenhouse PAR 7");
  });

  it("takes the name the unit holds as its current one", async () => {
    driver.initialize(tableTransport({ "get_name\n": "\r\nGreenhouse PAR 7\r\n" }));

    expect(await driver.currentName()).toBe("Greenhouse PAR 7");
  });

  // The same rule that keeps the default out of the unit's identity.
  it("reports no current name while the unit holds the firmware's default", async () => {
    driver.initialize(tableTransport({ "get_name\n": "\r\nNoName\r\n" }));

    expect(await driver.currentName()).toBeUndefined();
  });

  it("fails a name read the unit does not answer", async () => {
    driver.initialize(tableTransport({}));

    await expect(driver.readName()).rejects.toThrow(/timeout|did not answer/i);
  });

  it("clears buffered state and disconnects when destroyed", async () => {
    const transport = tableTransport({});
    driver.initialize(transport);

    await driver.destroy();

    expect(transport.disconnect).toHaveBeenCalledOnce();
    await expect(driver.execute("hello")).rejects.toThrow(/not initialized/);
  });
});
