/**
 * Web Serial Adapter
 * Uses the Web Serial API (Chrome, Edge, Opera - desktop only)
 */
import type { Logger } from "../../utils/logger/logger.ts";
import { defaultLogger } from "../../utils/logger/logger.ts";
import { DEVICE_LOST } from "../interface.ts";
import type { IReopenableTransportAdapter, SerialPortSettings } from "../interface.ts";
import { ChooserClosedError } from "./chooser-closed-error.ts";

// Web Serial API type declarations
declare global {
  interface Navigator {
    serial?: Serial;
  }
}

interface Serial {
  requestPort(options?: SerialPortRequestOptions): Promise<SerialPort>;
  getPorts(): Promise<SerialPort[]>;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

interface SerialPortRequestOptions {
  filters?: SerialPortFilter[];
}

interface SerialPortFilter {
  usbVendorId?: number;
  usbProductId?: number;
}

/** What the browser says about a port before it is opened. */
export interface SerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
  /** Set for a paired Bluetooth Classic device that offers the Serial Port Profile. */
  bluetoothServiceClassId?: number | string;
}

export interface SerialOutputSignals {
  dataTerminalReady?: boolean;
  requestToSend?: boolean;
  break?: boolean;
}

export interface SerialPort {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(options: SerialOptions): Promise<void>;
  close(): Promise<void>;
  getInfo(): SerialPortInfo;
  setSignals(signals: SerialOutputSignals): Promise<void>;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

export interface SerialOptions {
  baudRate: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: "none" | "even" | "odd";
  bufferSize?: number;
  flowControl?: "none" | "hardware";
}

/** How many reads may end in an error, with no byte between them, before the port counts as lost. */
const MAX_READ_ERRORS_IN_A_ROW = 10;

/** How one of a port's streams ended: closed by this side, or with the error the browser gave. */
interface EndedRead {
  hasRead: boolean;
  error?: Error;
}

/** Another program, such as a serial monitor, holds the port. */
export class SerialPortInUseError extends Error {
  readonly code = "PORT_IN_USE";

  constructor() {
    super(
      "Serial port is already in use. Close any other serial monitors (e.g. pio device monitor) and try again.",
    );
    this.name = "SerialPortInUseError";
  }
}

/**
 * Adapter for Web Serial API
 * Supported: Chrome, Edge, Opera (desktop only)
 * NOT supported: Mobile browsers, Firefox, Safari
 */
export class WebSerialAdapter implements IReopenableTransportAdapter {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private connected = false;
  /** Stays true when the reads gave up, as the port is still held then. */
  private isPortOpen = false;
  /** Set when the device itself went, so there is no port left to close. */
  private isPortGone = false;
  /** Why the port stopped being read without this side closing it. */
  private loss?: Error;
  private dataCallback?: (data: string) => void;
  private bytesCallback?: (data: Uint8Array) => void;
  private dataLostCallback?: () => void;
  private lostCallback?: (reason: Error) => void;
  private statusCallback?: (connected: boolean, error?: Error) => void;
  private reading = false;

  private readonly log: Logger;

  constructor(port: SerialPort, logger?: Logger) {
    this.port = port;
    this.log = logger ?? defaultLogger;
    this.setupDisconnectListener();
  }

  private readonly handlePortGone = (event: Event): void => {
    if (event.target === this.port) {
      this.isPortGone = true;
      this.connected = false;
      this.lose(new Error(DEVICE_LOST));
      this.statusCallback?.(false);
    }
  };

  private lose(reason: Error): void {
    if (this.loss) return;

    this.loss = reason;
    this.lostCallback?.(reason);
  }

  private setupDisconnectListener(): void {
    if (!this.port || !navigator.serial) return;

    // Monitor port for disconnect events
    navigator.serial.addEventListener("disconnect", this.handlePortGone);
  }

  // The listener sits on the browser's serial object, which outlives every adapter on a port.
  private removeDisconnectListener(): void {
    navigator.serial?.removeEventListener("disconnect", this.handlePortGone);
  }

  private async startReading(): Promise<void> {
    if (!this.port?.readable || this.reading) return;

    this.reading = true;
    let stream: ReadableStream<Uint8Array> | null = this.port.readable;
    let errorsInARow = 0;

    while (stream !== null) {
      const { hasRead, error } = await this.readStream(stream);
      errorsInARow = hasRead ? 1 : errorsInARow + 1;
      stream = error === undefined ? null : this.streamAfter(stream, error, errorsInARow);
    }

    this.reading = false;
  }

  /**
   * The stream to read on with after an error, or null once the port is closed or lost. A break,
   * a framing or parity error or an overrun ends a stream and the browser offers a new one in
   * its place, so the port is still there; a lost device leaves none.
   */
  private streamAfter(
    failed: ReadableStream<Uint8Array>,
    error: Error,
    errorsInARow: number,
  ): ReadableStream<Uint8Array> | null {
    if (!this.reading) return null;

    const next = this.port?.readable ?? null;
    const hasNewStream = next !== null && next !== failed;
    const isRecovered = hasNewStream && errorsInARow < MAX_READ_ERRORS_IN_A_ROW;
    if (isRecovered) {
      this.log.warn("Serial port reported a read error and reads on:", error);
      this.dataLostCallback?.();
      return next;
    }

    this.log.error("Error reading from serial port:", error);
    this.isPortGone ||= !hasNewStream;
    this.connected = false;
    this.lose(error);
    this.statusCallback?.(false, error);
    return null;
  }

  private async readStream(stream: ReadableStream<Uint8Array>): Promise<EndedRead> {
    const reader = stream.getReader();
    this.reader = reader;
    let hasRead = false;

    try {
      const decoder = new TextDecoder();

      while (this.reading) {
        const { value, done } = await reader.read();

        if (done) {
          break;
        }

        hasRead = true;
        this.bytesCallback?.(value);
        const text = decoder.decode(value, { stream: true });
        this.dataCallback?.(text);
      }
      return { hasRead };
    } catch (error) {
      return { hasRead, error: error instanceof Error ? error : new Error(String(error)) };
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // reader may already be released by disconnect()
      }
      this.reader = null;
    }
  }

  /** The port this adapter opened, which stays usable after a disconnect to be opened again. */
  get serialPort(): SerialPort | null {
    return this.port;
  }

  isConnected(): boolean {
    return this.connected;
  }

  private get openWriter(): WritableStreamDefaultWriter<Uint8Array> {
    if (this.writer) return this.writer;

    throw this.loss ?? new Error("Writer not initialized");
  }

  async send(data: string): Promise<void> {
    const encoder = new TextEncoder();
    const encoded = encoder.encode(data);
    await this.openWriter.write(encoded);
  }

  onDataReceived(callback: (data: string) => void): void {
    this.dataCallback = callback;
  }

  async sendBytes(data: Uint8Array): Promise<void> {
    await this.openWriter.write(data);
  }

  onBytesReceived(callback: (data: Uint8Array) => void): void {
    this.bytesCallback = callback;
  }

  onDataLost(callback: () => void): void {
    this.dataLostCallback = callback;
  }

  onLost(callback: (reason: Error) => void): void {
    this.lostCallback = callback;
  }

  onStatusChanged(callback: (connected: boolean, error?: Error) => void): void {
    this.statusCallback = callback;
  }

  /** The browser refuses to cancel or close what a lost device left, and that says nothing new. */
  private reportHeld(message: string, error: unknown): void {
    if (!this.isPortGone) {
      this.log.error(message, error);
    }
  }

  async disconnect(): Promise<void> {
    this.reading = false;
    this.removeDisconnectListener();

    // Grab local references — the startReading() finally block may null these out
    const reader = this.reader;
    const writer = this.writer;

    this.reader = null;
    this.writer = null;

    if (reader) {
      try {
        await reader.cancel();
        reader.releaseLock();
      } catch (error) {
        this.reportHeld("Error releasing reader:", error);
      }
    }

    if (writer) {
      try {
        writer.releaseLock();
      } catch (error) {
        this.reportHeld("Error releasing writer:", error);
      }
    }

    if (this.port) {
      try {
        await this.port.close();
        this.isPortOpen = false;
      } catch (error) {
        this.reportHeld("Error closing port:", error);
      }
    }

    this.connected = false;
    this.statusCallback?.(false);
  }

  /** The same port at other settings: the browser cannot change a baud rate on an open port. */
  async reopen(settings: SerialPortSettings): Promise<WebSerialAdapter> {
    const port = this.port;
    if (!port) {
      throw new Error("Serial port was never opened");
    }

    if (this.isPortOpen) {
      await this.disconnect();
    }
    this.removeDisconnectListener();
    return WebSerialAdapter.connect(port, settings, this.log);
  }

  /**
   * Check if Web Serial is supported
   */
  static isSupported(): boolean {
    return typeof navigator !== "undefined" && "serial" in navigator;
  }

  /**
   * Request port from user and connect
   */
  static async requestAndConnect(
    options?: SerialOptions,
    logger?: Logger,
  ): Promise<WebSerialAdapter> {
    const port = await WebSerialAdapter.requestPort();
    return await WebSerialAdapter.connect(port, options, logger);
  }

  /** Opens the browser's list and returns the one port picked, unopened. */
  static async requestPort(): Promise<SerialPort> {
    if (!WebSerialAdapter.isSupported()) {
      throw new Error("Web Serial not supported in this browser");
    }

    const port = await navigator.serial?.requestPort().catch((error: unknown) => {
      throw ChooserClosedError.from(error);
    });

    if (!port) {
      throw new Error("No serial port selected");
    }

    return port;
  }

  /** The ports this site was allowed before and that are present now, unopened, with no list. */
  static async knownPorts(): Promise<SerialPort[]> {
    if (!WebSerialAdapter.isSupported()) {
      return [];
    }

    return (await navigator.serial?.getPorts()) ?? [];
  }

  /**
   * Connect to an existing serial port
   */
  static async connect(
    port: SerialPort,
    options: SerialOptions = {
      baudRate: 115200,
      dataBits: 8,
      stopBits: 1,
      parity: "none",
    },
    logger?: Logger,
  ): Promise<WebSerialAdapter> {
    try {
      await port.open(options);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes("open") || msg.includes("locked") || msg.includes("use")) {
        throw new SerialPortInUseError();
      }
      throw error;
    }

    const adapter = new WebSerialAdapter(port, logger);
    adapter.isPortOpen = true;

    // Set up writer
    if (port.writable) {
      adapter.writer = port.writable.getWriter();
    }

    // Start reading — if the port is grabbed by another process,
    // the read loop will error almost immediately with "device has been lost".
    // We use a short race to detect that before returning.
    const earlyError = new Promise<Error | null>((resolve) => {
      adapter.statusCallback = (connected, error) => {
        if (!connected && error) {
          resolve(error);
        }
      };
      // If no error after 300ms, the port is healthy
      setTimeout(() => resolve(null), 300);
    });

    void adapter.startReading();

    const portError = await earlyError;
    adapter.statusCallback = undefined;

    if (portError) {
      // Clean up before throwing
      adapter.connected = false;
      try {
        await adapter.disconnect();
      } catch {
        // ignore
      }
      throw new SerialPortInUseError();
    }

    adapter.connected = true;

    return adapter;
  }
}
