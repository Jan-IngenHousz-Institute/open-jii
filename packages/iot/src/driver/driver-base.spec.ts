import { describe, it, expect, vi, beforeEach } from "vitest";

import type { ITransportAdapter } from "../transport/interface.ts";
import { AmbitDriver } from "./ambit/driver.ts";
import { AmbyteDriver } from "./ambyte/driver.ts";
import { DeviceDriver } from "./driver-base.ts";
import type { CommandResult } from "./driver-base.ts";
import { GenericCommandConnector } from "./generic/command-connector.ts";
import { GenericDeviceDriver } from "./generic/driver.ts";
import { MiniParDriver } from "./minipar/driver.ts";
import { MultispeqDriver } from "./multispeq/driver.ts";
import { createMockTransport as createLiveTransport } from "./testing/mock-transport.ts";

// Concrete subclass for testing the abstract base class
class TestDriver extends DeviceDriver {
  async execute<T = unknown>(_command: string | object): Promise<CommandResult<T>> {
    this.ensureInitialized();
    return Promise.resolve({ success: true, data: "test" as unknown as T });
  }

  // Expose protected method for testing
  public testEnsureInitialized(): void {
    this.ensureInitialized();
  }
}

function createMockTransport(): ITransportAdapter {
  return {
    isConnected: vi.fn().mockReturnValue(true),
    send: vi.fn().mockResolvedValue(undefined),
    onDataReceived: vi.fn(),
    onStatusChanged: vi.fn(),
    disconnect: vi.fn().mockResolvedValue(undefined),
  };
}

describe("DeviceDriver", () => {
  let driver: TestDriver;
  let transport: ITransportAdapter;

  beforeEach(() => {
    driver = new TestDriver();
    transport = createMockTransport();
  });

  describe("initialize", () => {
    it("should set transport and mark as initialized", () => {
      void driver.initialize(transport);

      // Should not throw after initialization
      expect(() => driver.testEnsureInitialized()).not.toThrow();
    });
  });

  describe("ensureInitialized", () => {
    it("should throw when not initialized", () => {
      expect(() => driver.testEnsureInitialized()).toThrow(
        "Driver not initialized. Call initialize() first.",
      );
    });

    it("should not throw after initialization", () => {
      void driver.initialize(transport);
      expect(() => driver.testEnsureInitialized()).not.toThrow();
    });
  });

  describe("execute", () => {
    it("should throw when not initialized", async () => {
      await expect(driver.execute("test")).rejects.toThrow(
        "Driver not initialized. Call initialize() first.",
      );
    });

    it("should succeed when initialized", async () => {
      void driver.initialize(transport);
      const result = await driver.execute("test");
      expect(result.success).toBe(true);
    });
  });

  describe("a reply the serial line lost part of", () => {
    const info = '{"status":"success","data":{"device_name":"Sensor"}}\n';

    it.each([
      ["a MultispeQ", new MultispeqDriver(), "MultispeQ Ready\r\n"],
      ["an Ambit", new AmbitDriver({ quietWindowMs: 5 }), "NEW Ambit Ready\n"],
      ["a MiniPAR", new MiniParDriver(), "MiniPAR,1.1,1.05\r\n"],
      ["an Ambyte", new AmbyteDriver({ settleMs: 5 }), "hello\r\n12.5\r\nambyte> "],
      ["a generic device", new GenericDeviceDriver(), info],
      ["an unidentified device", new GenericCommandConnector(), "12.5\n"],
    ])("fails the command of %s, and not the next one", async (_name, family, reply) => {
      const line = createLiveTransport();
      let isBreaking = false;
      vi.mocked(line.send).mockImplementation(() => {
        setTimeout(() => {
          line.simulateData(reply.slice(0, 3));
          if (isBreaking) line.simulateDataLoss();
          line.simulateData(reply.slice(3));
        }, 0);
        return Promise.resolve();
      });
      await family.initialize(line);

      isBreaking = true;
      const broken = await family.execute("hello");
      isBreaking = false;
      const next = await family.execute("hello");

      expect(broken).toMatchObject({
        success: false,
        error: { message: "The serial line lost data during the reply" },
      });
      expect(next.success).toBe(true);
      expect(line.disconnect).not.toHaveBeenCalled();
    });
  });

  describe("destroy", () => {
    it("should disconnect transport and mark as uninitialized", async () => {
      void driver.initialize(transport);
      await driver.destroy();

      expect(transport.disconnect).toHaveBeenCalled();
      expect(() => driver.testEnsureInitialized()).toThrow();
    });

    it("should handle destroy when not initialized", async () => {
      // Should not throw
      await expect(driver.destroy()).resolves.toBeUndefined();
    });
  });
});
