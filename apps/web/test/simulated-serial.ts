import type { SerialPort } from "@repo/iot/transport/web";

/**
 * The browser's serial interface with one unit on a cable, whose port behaves as the browser's
 * does once that cable is pulled or the line is too broken to read.
 */
export class SimulatedSerial extends EventTarget {
  readonly port: SerialPort;
  /** Every line the unit was sent, in order. */
  readonly heard: string[] = [];
  /** From here on the unit takes a line and says nothing. */
  isSilent = false;

  private reading?: ReadableStreamDefaultController<Uint8Array>;
  private writing?: WritableStreamDefaultController;
  private isOpen = false;
  private isUnplugged = false;

  /** `answer` is what the unit prints to a line. */
  constructor(private readonly answer: (line: string) => string) {
    super();
    this.port = {
      readable: null,
      writable: null,
      open: () => this.open(),
      close: () => this.close(),
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      setSignals: () => Promise.resolve(),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
  }

  requestPort(): Promise<SerialPort> {
    return Promise.resolve(this.port);
  }

  getPorts(): Promise<SerialPort[]> {
    return Promise.resolve([this.port]);
  }

  /** The cable comes out: both streams fail, and the browser refuses to close what is left. */
  loseStreams(): void {
    const lost = new Error("The device has been lost.");
    this.isUnplugged = true;
    this.port.readable = null;
    this.reading?.error(lost);
    this.writing?.error(lost);
  }

  /** The browser's own word that the port is gone, sent to its serial object. */
  announceGone(): void {
    const event = new Event("disconnect");
    Object.defineProperty(event, "target", { value: this.port });
    this.dispatchEvent(event);
  }

  /** The line fails, and the browser offers a new stream in place of the broken one. */
  breakLine(): void {
    const broken = this.reading;
    this.openStream();
    broken?.error(new Error("Framing error"));
  }

  private open(): Promise<void> {
    if (this.isOpen) return Promise.reject(new Error("The port is already open."));

    this.isOpen = true;
    this.openStream();
    this.port.writable = new WritableStream<Uint8Array>({
      start: (controller) => {
        this.writing = controller;
      },
      write: (chunk) => this.take(new TextDecoder().decode(chunk)),
    });
    return Promise.resolve();
  }

  private close(): Promise<void> {
    if (this.isUnplugged) return Promise.reject(new Error("The port is already closed."));

    this.isOpen = false;
    return Promise.resolve();
  }

  private openStream(): void {
    this.port.readable = new ReadableStream<Uint8Array>({
      start: (controller) => {
        this.reading = controller;
      },
    });
  }

  private take(line: string): void {
    this.heard.push(line.trim());
    if (this.isSilent) return;

    this.reading?.enqueue(new TextEncoder().encode(this.answer(line.trim())));
  }
}
