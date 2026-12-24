import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { AmbitDriver } from "../../driver/ambit/driver.ts";
import type { Logger } from "../../utils/logger/logger.ts";
import { DEVICE_LOST } from "../interface.ts";
import { ChooserClosedError } from "./chooser-closed-error.ts";
import { SerialPortInUseError, WebSerialAdapter } from "./serial.ts";

// --- Mock helpers ---

function createMockReader() {
  const chunks: { value: Uint8Array; done: boolean }[] = [];
  let resolveRead: ((result: { value: Uint8Array; done: boolean }) => void) | null = null;

  return {
    read: vi.fn(() => {
      if (chunks.length > 0) {
        return Promise.resolve(chunks.shift());
      }
      return new Promise<{ value: Uint8Array; done: boolean }>((resolve) => {
        resolveRead = resolve;
      });
    }),
    cancel: vi.fn(() => {
      if (resolveRead) {
        resolveRead({ value: new Uint8Array(), done: true });
      }
      return Promise.resolve();
    }),
    releaseLock: vi.fn(),
    // Test helpers
    pushChunk(text: string) {
      const encoded = new TextEncoder().encode(text);
      const chunk = { value: encoded, done: false };
      if (resolveRead) {
        const r = resolveRead;
        resolveRead = null;
        r(chunk);
      } else {
        chunks.push(chunk);
      }
    },
    pushDone() {
      const chunk = { value: new Uint8Array(), done: true };
      if (resolveRead) {
        const r = resolveRead;
        resolveRead = null;
        r(chunk);
      } else {
        chunks.push(chunk);
      }
    },
  };
}

function createMockWriter() {
  return {
    write: vi.fn().mockResolvedValue(undefined),
    releaseLock: vi.fn(),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

interface MockSerialPort {
  readable: { getReader: () => ReturnType<typeof createMockReader> } | null;
  writable: { getWriter: () => ReturnType<typeof createMockWriter> } | null;
  open: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
}

type SerialPort = ConstructorParameters<typeof WebSerialAdapter>[0];

function createMockPort(
  reader: ReturnType<typeof createMockReader>,
  writer: ReturnType<typeof createMockWriter>,
): MockSerialPort {
  return {
    readable: { getReader: () => reader },
    writable: { getWriter: () => writer },
    open: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
}

/** A port of the adapter's own type over real streams, which a reopen replaces as a browser's does. */
function streamPort() {
  const open = vi.fn<SerialPort["open"]>(() => {
    port.readable = new ReadableStream<Uint8Array>();
    port.writable = new WritableStream<Uint8Array>();
    return Promise.resolve();
  });
  const close = vi.fn<SerialPort["close"]>(() => {
    port.readable = null;
    port.writable = null;
    return Promise.resolve();
  });
  const port: SerialPort = {
    readable: null,
    writable: null,
    open,
    close,
    getInfo: () => ({}),
    setSignals: () => Promise.resolve(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  return { port, open, close };
}

function asListeningSerial(): {
  addEventListener: (type: string, listener: EventListener) => void;
} {
  if (!navigator.serial) throw new Error("No serial on this navigator");
  return navigator.serial;
}

function asMockSerial(): { requestPort: ReturnType<typeof vi.fn> } {
  return navigator.serial as unknown as { requestPort: ReturnType<typeof vi.fn> };
}

// --- Tests ---

describe("WebSerialAdapter", () => {
  let originalNavigator: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    // Provide a mock navigator.serial
    Object.defineProperty(globalThis, "navigator", {
      value: {
        serial: {
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          requestPort: vi.fn(),
          getPorts: vi.fn(),
        },
      },
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    if (originalNavigator) {
      Object.defineProperty(globalThis, "navigator", originalNavigator);
    } else {
      // @ts-expect-error cleanup
      delete globalThis.navigator;
    }
  });

  describe("isSupported", () => {
    it("should return true when navigator.serial exists", () => {
      expect(WebSerialAdapter.isSupported()).toBe(true);
    });

    it("should return false when navigator.serial is missing", () => {
      Object.defineProperty(globalThis, "navigator", {
        value: {},
        writable: true,
        configurable: true,
      });
      expect(WebSerialAdapter.isSupported()).toBe(false);
    });
  });

  describe("constructor", () => {
    it("should set up disconnect listener", () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      new WebSerialAdapter(port as unknown as SerialPort);

      expect(
        (navigator.serial as unknown as { addEventListener: ReturnType<typeof vi.fn> })
          .addEventListener,
      ).toHaveBeenCalledWith("disconnect", expect.any(Function));
    });
  });

  describe("send", () => {
    it("should encode and write data via writer", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);
      // Manually assign writer (normally done in connect)
      // @ts-expect-error accessing private field for testing
      adapter.writer = writer;

      await adapter.send("hello");

      expect(writer.write).toHaveBeenCalledWith(new TextEncoder().encode("hello"));
    });

    it("should throw when writer is not initialized", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);

      await expect(adapter.send("test")).rejects.toThrow("Writer not initialized");
    });
  });

  describe("bytes", () => {
    /** A port over real streams: what the adapter writes is kept, and chunks arrive when pushed. */
    function pushablePort() {
      const written: Uint8Array[] = [];
      let push: (chunk: Uint8Array) => void = () => undefined;
      const port: SerialPort = {
        readable: new ReadableStream<Uint8Array>({
          start(controller) {
            push = (chunk) => controller.enqueue(chunk);
          },
        }),
        writable: new WritableStream<Uint8Array>({
          write(chunk) {
            written.push(chunk);
          },
        }),
        open: () => Promise.resolve(),
        close: () => Promise.resolve(),
        getInfo: () => ({}),
        setSignals: () => Promise.resolve(),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      return { port, written, push: (chunk: Uint8Array) => push(chunk) };
    }

    it("writes bytes above 127 as they are, where text would encode them as two", async () => {
      const { port, written } = pushablePort();
      const adapter = await WebSerialAdapter.connect(port);

      const frame = new Uint8Array([0xa0, 35, 0, 0, 0, 0, 0, 0, 0]);
      await adapter.sendBytes(frame);

      expect(written).toEqual([frame]);
      await adapter.disconnect();
    });

    it("hands each chunk over as bytes before it is decoded as text", async () => {
      const { port, push } = pushablePort();
      const adapter = await WebSerialAdapter.connect(port);
      const bytes: Uint8Array[] = [];
      const text: string[] = [];
      adapter.onBytesReceived((chunk) => bytes.push(chunk));
      adapter.onDataReceived((chunk) => text.push(chunk));

      const chunk = new Uint8Array([0xa1, 0x01, 0xff, 0xf0]);
      push(chunk);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(bytes).toEqual([chunk]);
      expect(text.join("")).not.toContain("\u00a1");
      await adapter.disconnect();
    });
  });

  describe("onDataReceived", () => {
    it("should store the callback", () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);
      const cb = vi.fn();
      adapter.onDataReceived(cb);

      // Verify callback is stored (indirectly tested via reading loop)
      expect(adapter.isConnected()).toBe(false);
    });
  });

  describe("startReading", () => {
    it("should catch read errors and report via statusCallback", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);
      const statusCb = vi.fn();
      adapter.onStatusChanged(statusCb);

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        // noop
      });

      // @ts-expect-error accessing private
      adapter.reader = reader;
      // @ts-expect-error accessing private
      adapter.reading = false;

      // Start reading by calling private method
      reader.read.mockRejectedValue(new Error("device lost"));

      // @ts-expect-error accessing private
      await adapter.startReading();

      expect(consoleSpy).toHaveBeenCalledWith("Error reading from serial port:", expect.any(Error));
      expect(statusCb).toHaveBeenCalledWith(false, expect.any(Error));
      consoleSpy.mockRestore();
    });
  });

  describe("a read error", () => {
    /**
     * A port whose streams can fail: the browser gives a new one to read after a line error and
     * none after a loss, and refuses to close what a lost device left.
     */
    function failingPort() {
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      let writing: WritableStreamDefaultController | undefined;
      let isOpen = false;
      let isLost = false;
      const close = vi.fn<SerialPort["close"]>(() => {
        if (isLost) return Promise.reject(new Error("The port is already closed."));
        isOpen = false;
        return Promise.resolve();
      });

      function openStream() {
        port.readable = new ReadableStream<Uint8Array>({
          start(started) {
            controller = started;
          },
        });
      }

      const port: SerialPort = {
        readable: null,
        writable: null,
        open: () => {
          if (isOpen) return Promise.reject(new Error("The port is already open."));
          isOpen = true;
          openStream();
          port.writable = new WritableStream<Uint8Array>({
            start(started) {
              writing = started;
            },
          });
          return Promise.resolve();
        },
        close,
        getInfo: () => ({}),
        setSignals: () => Promise.resolve(),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };

      return {
        port,
        close,
        print: (text: string) => controller?.enqueue(new TextEncoder().encode(text)),
        breakLine: () => {
          const failed = controller;
          openStream();
          failed?.error(new DOMException("Break received", "BreakError"));
        },
        lose: () => {
          const lost = new DOMException("The device has been lost.", "NetworkError");
          isLost = true;
          port.readable = null;
          controller?.error(lost);
          writing?.error(lost);
        },
        /** The browser's event, which reaches its serial object with the port as the target. */
        announceGone: () => {
          const event = new Event("disconnect");
          Object.defineProperty(event, "target", { value: port });
          vi.mocked(asListeningSerial().addEventListener).mock.calls.forEach(([, listener]) =>
            listener(event),
          );
        },
      };
    }

    const readError = "Error reading from serial port:";

    const logged = vi.fn<Logger["error"]>();
    const quiet: Logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: logged,
    };
    beforeEach(() => logged.mockClear());

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    async function connected() {
      const serial = failingPort();
      const adapter = await WebSerialAdapter.connect(serial.port, undefined, quiet);
      const text: string[] = [];
      const statuses: boolean[] = [];
      adapter.onDataReceived((chunk) => text.push(chunk));
      adapter.onStatusChanged((isConnected) => statuses.push(isConnected));
      return { ...serial, adapter, text, statuses };
    }

    it("reads on when the browser gives the port a new stream", async () => {
      const { adapter, breakLine, print, text, statuses } = await connected();

      print("NEW ");
      await flush();
      breakLine();
      await flush();
      print("Ready");
      await flush();

      expect(text.join("")).toBe("NEW Ready");
      expect(statuses).toEqual([]);
      expect(adapter.isConnected()).toBe(true);
      await adapter.disconnect();
    });

    // The two halves join into a number that reads as well as the one the unit measured.
    it("fails an Ambit's reading that arrived with a digit missing, once the rest is in", async () => {
      const { adapter, breakLine, print } = await connected();
      const driver = new AmbitDriver({ quietWindowMs: 20, timeoutMs: 500 }, quiet);
      const initialized = driver.initialize(adapter);
      await flush();
      print("NEW Ambit Ready\n");
      await initialized;

      const reading = driver.execute("get_par");
      await flush();
      print("40");
      await flush();
      breakLine();
      await flush();
      print(".12\n");
      const broken = await reading;

      const second = driver.execute("get_par");
      await flush();
      print("402.12\n");

      expect(broken).toEqual({
        success: false,
        error: new Error("The serial line lost data during the reply"),
      });
      expect(await second).toMatchObject({ success: true, data: { par: 402.12 } });
      expect(adapter.isConnected()).toBe(true);
      await adapter.disconnect();
    });

    it("does not take a unit whose line breaks while the port opens for a port in use", async () => {
      const { port, breakLine } = failingPort();
      const connecting = WebSerialAdapter.connect(port, undefined, quiet);
      await flush();
      breakLine();

      expect((await connecting).isConnected()).toBe(true);
    });

    it("counts the port as lost once every read in a row ends in an error", async () => {
      const { adapter, breakLine, statuses } = await connected();

      for (let error = 0; error < 9; error += 1) {
        breakLine();
        await flush();
      }
      expect(statuses).toEqual([]);

      breakLine();
      await flush();

      expect(statuses).toEqual([false]);
      expect(adapter.isConnected()).toBe(false);
    });

    it("closes a port it gave up reading before it opens it again", async () => {
      const { adapter, breakLine, close } = await connected();
      for (let error = 0; error < 10; error += 1) {
        breakLine();
        await flush();
      }
      expect(adapter.isConnected()).toBe(false);

      const reopened = await adapter.reopen({ baudRate: 9600 });

      expect(close).toHaveBeenCalledOnce();
      expect(reopened.isConnected()).toBe(true);
      await reopened.disconnect();
    });

    it("starts the count again once a byte arrives", async () => {
      const { adapter, breakLine, print, statuses } = await connected();

      for (let error = 0; error < 30; error += 1) {
        print(".");
        await flush();
        breakLine();
        await flush();
      }

      expect(statuses).toEqual([]);
      await adapter.disconnect();
    });

    it("reports a device that left no stream as gone, and closes its port on disconnect", async () => {
      const { adapter, close, lose, statuses } = await connected();

      lose();
      await flush();

      expect(statuses).toEqual([false]);
      expect(adapter.isConnected()).toBe(false);

      await adapter.disconnect();

      expect(close).toHaveBeenCalledOnce();
    });

    it.each([
      { order: "with", logs: [] },
      { order: "after", logs: [readError] },
    ])(
      "names the loss once closed, and logs no close, when the event comes $order the read error",
      async ({ order, logs }) => {
        const { adapter, announceGone, lose } = await connected();
        const reasons: Error[] = [];
        adapter.onLost((reason) => reasons.push(reason));
        // Closing reports false once more, so only the first report closes.
        const closeOnce = vi
          .fn(() => Promise.resolve())
          .mockImplementationOnce(() => adapter.disconnect());
        adapter.onStatusChanged(() => void closeOnce());

        lose();
        if (order === "after") await flush();
        announceGone();
        await flush();

        expect(reasons).toEqual([expect.objectContaining({ message: DEVICE_LOST })]);
        await expect(adapter.send("hello")).rejects.toThrow(DEVICE_LOST);
        await expect(adapter.sendBytes(new Uint8Array([1]))).rejects.toThrow(DEVICE_LOST);
        expect(logged.mock.calls.map(([message]) => message)).toEqual(logs);
      },
    );

    it("still reports a port that will not close when only its reads gave up", async () => {
      const { adapter, breakLine, close } = await connected();
      for (let error = 0; error < 10; error += 1) {
        breakLine();
        await flush();
      }
      close.mockRejectedValueOnce(new Error("close failed"));

      await adapter.disconnect();

      expect(logged).toHaveBeenLastCalledWith("Error closing port:", new Error("close failed"));
      await expect(adapter.send("hello")).rejects.toThrow("Break received");
    });
  });

  describe("disconnect", () => {
    it("should cancel reader, release locks, and close port", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);
      // @ts-expect-error accessing private
      adapter.reader = reader;
      // @ts-expect-error accessing private
      adapter.writer = writer;

      await adapter.disconnect();

      expect(reader.cancel).toHaveBeenCalled();
      expect(reader.releaseLock).toHaveBeenCalled();
      expect(writer.releaseLock).toHaveBeenCalled();
      expect(port.close).toHaveBeenCalled();
    });

    it("should set connected to false and invoke status callback", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);
      const statusCb = vi.fn();
      adapter.onStatusChanged(statusCb);

      await adapter.disconnect();

      expect(adapter.isConnected()).toBe(false);
      expect(statusCb).toHaveBeenCalledWith(false);
    });

    it("should handle reader.cancel error gracefully", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      reader.cancel.mockRejectedValue(new Error("cancel failed"));

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);
      // @ts-expect-error accessing private
      adapter.reader = reader;
      // @ts-expect-error accessing private
      adapter.writer = writer;

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        // noop
      });

      await adapter.disconnect();

      expect(consoleSpy).toHaveBeenCalledWith("Error releasing reader:", expect.any(Error));
      consoleSpy.mockRestore();
    });

    it("should handle writer.releaseLock error gracefully", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      writer.releaseLock.mockImplementation(() => {
        throw new Error("releaseLock failed");
      });

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);
      // @ts-expect-error accessing private
      adapter.writer = writer;

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        // noop
      });

      await adapter.disconnect();

      expect(consoleSpy).toHaveBeenCalledWith("Error releasing writer:", expect.any(Error));
      consoleSpy.mockRestore();
    });

    it("should handle port.close error gracefully", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      port.close.mockRejectedValue(new Error("close failed"));

      const adapter = new WebSerialAdapter(port as unknown as SerialPort);

      const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {
        // noop
      });

      await adapter.disconnect();

      expect(consoleSpy).toHaveBeenCalledWith("Error closing port:", expect.any(Error));
      consoleSpy.mockRestore();
    });
  });

  describe("connect", () => {
    it("should open port with default options", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      // Simulate reading loop staying alive for 300ms
      reader.read.mockImplementation(
        () =>
          new Promise(() => {
            /* never resolves — simulates waiting for data */
          }),
      );

      const adapter = await WebSerialAdapter.connect(port as unknown as SerialPort);

      expect(port.open).toHaveBeenCalledWith({
        baudRate: 115200,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
      });
      expect(adapter.isConnected()).toBe(true);
      // A caller can hand the port on and open it again after a disconnect.
      expect(adapter.serialPort).toBe(port);
    });

    it("should throw user-friendly error on port-in-use open failure", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);
      port.open.mockRejectedValue(new Error("Port is already open"));

      const refusal = WebSerialAdapter.connect(port as unknown as SerialPort);
      await expect(refusal).rejects.toThrow(/already in use/);
      await expect(refusal).rejects.toBeInstanceOf(SerialPortInUseError);
    });

    it("should rethrow non-port-in-use errors", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);
      port.open.mockRejectedValue(new Error("Permission denied"));

      await expect(WebSerialAdapter.connect(port as unknown as SerialPort)).rejects.toThrow(
        "Permission denied",
      );
    });

    it("should detect early read error and throw port-in-use", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      // Simulate startReading calling statusCallback with an error almost immediately
      reader.read.mockRejectedValue(new Error("device has been lost"));

      await expect(WebSerialAdapter.connect(port as unknown as SerialPort)).rejects.toMatchObject({
        code: "PORT_IN_USE",
      });
    });
  });

  describe("reopen", () => {
    it("closes the port and opens the same one at other settings", async () => {
      const { port, open, close } = streamPort();
      const adapter = await WebSerialAdapter.connect(port);

      const reopened = await adapter.reopen({
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
      });

      expect(close).toHaveBeenCalledOnce();
      expect(open).toHaveBeenLastCalledWith({
        baudRate: 9600,
        dataBits: 8,
        stopBits: 1,
        parity: "none",
      });
      expect(adapter.isConnected()).toBe(false);
      expect(reopened.isConnected()).toBe(true);
    });

    it("leaves the browser's serial with one disconnect listener however often the port reopens", async () => {
      const listeners = new Set<EventListener>();
      Object.defineProperty(globalThis, "navigator", {
        value: {
          serial: {
            addEventListener: (_type: string, listener: EventListener) => listeners.add(listener),
            removeEventListener: (_type: string, listener: EventListener) =>
              listeners.delete(listener),
          },
        },
        writable: true,
        configurable: true,
      });
      const { port } = streamPort();

      const adapter = await WebSerialAdapter.connect(port);
      const reopened = await adapter.reopen({ baudRate: 9600 });
      const last = await reopened.reopen({ baudRate: 57600 });

      expect(listeners.size).toBe(1);

      await last.disconnect();

      expect(listeners.size).toBe(0);
    });

    it("opens a port that was already closed without closing it again", async () => {
      const { port, open, close } = streamPort();
      const adapter = await WebSerialAdapter.connect(port);
      await adapter.disconnect();

      await adapter.reopen({ baudRate: 57600 });

      expect(close).toHaveBeenCalledOnce();
      expect(open).toHaveBeenLastCalledWith({ baudRate: 57600 });
    });
  });

  describe("requestAndConnect", () => {
    it("should throw when Web Serial is not supported", async () => {
      Object.defineProperty(globalThis, "navigator", {
        value: {},
        writable: true,
        configurable: true,
      });

      await expect(WebSerialAdapter.requestAndConnect()).rejects.toThrow(
        "Web Serial not supported",
      );
    });

    it("should throw when no port is selected", async () => {
      asMockSerial().requestPort.mockResolvedValue(null);

      await expect(WebSerialAdapter.requestAndConnect()).rejects.toThrow("No serial port selected");
    });

    it("should connect when port is selected", async () => {
      const reader = createMockReader();
      const writer = createMockWriter();
      const port = createMockPort(reader, writer);

      asMockSerial().requestPort.mockResolvedValue(port);

      // Simulate reading loop staying alive for 300ms
      reader.read.mockImplementation(
        () =>
          new Promise(() => {
            /* never resolves */
          }),
      );

      const adapter = await WebSerialAdapter.requestAndConnect();

      expect(adapter.isConnected()).toBe(true);
    });
  });

  describe("requestPort", () => {
    it("returns the port picked in the list without opening it", async () => {
      const port = createMockPort(createMockReader(), createMockWriter());
      asMockSerial().requestPort.mockResolvedValue(port);

      await expect(WebSerialAdapter.requestPort()).resolves.toBe(port);
      expect(port.open).not.toHaveBeenCalled();
    });

    it("tells a list closed without a choice from a browser that refused to show it", async () => {
      const closed = new DOMException("No port selected by the user.", "NotFoundError");
      const refused = new DOMException("Must be handling a user gesture.", "SecurityError");
      asMockSerial().requestPort.mockRejectedValueOnce(closed).mockRejectedValueOnce(refused);

      await expect(WebSerialAdapter.requestPort()).rejects.toBeInstanceOf(ChooserClosedError);
      await expect(WebSerialAdapter.requestPort()).rejects.toBe(refused);
    });
  });

  describe("knownPorts", () => {
    it("returns the ports allowed before, unopened, without the list", async () => {
      const port = createMockPort(createMockReader(), createMockWriter());
      const getPorts = vi.fn().mockResolvedValue([port]);
      const requestPort = vi.fn();
      Object.defineProperty(globalThis, "navigator", {
        value: {
          serial: {
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            requestPort,
            getPorts,
          },
        },
        writable: true,
        configurable: true,
      });

      await expect(WebSerialAdapter.knownPorts()).resolves.toEqual([port]);
      expect(requestPort).not.toHaveBeenCalled();
      expect(port.open).not.toHaveBeenCalled();
    });

    it("returns none where Web Serial is missing", async () => {
      Object.defineProperty(globalThis, "navigator", {
        value: {},
        writable: true,
        configurable: true,
      });

      await expect(WebSerialAdapter.knownPorts()).resolves.toEqual([]);
    });
  });
});
