/** The USB ids a port gives, which are its adapter's where the unit has one. */
export interface PortIds {
  usbVendorId: number;
  usbProductId: number;
}

export interface ChosenPort {
  portId: string;
  ids: PortIds;
}

/**
 * What the page side of the bench asks of the Node side. Bytes cross between the two as
 * strings of one character per byte, so a binary frame arrives as it was written.
 */
export interface SerialHost {
  /** The unit the spec chose for this request, or null when it chose none. */
  requestPort(): Promise<ChosenPort | null>;
  /** Told each time the page opens a port, as opening one starts a unit whose adapter resets it. */
  open(portId: string): Promise<void>;
  write(portId: string, bytes: string): Promise<void>;
}

export interface SimulatedPort extends EventTarget {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(options: unknown): Promise<void>;
  close(): Promise<void>;
  forget(): Promise<void>;
  getInfo(): PortIds;
}

export interface SimulatedSerial extends EventTarget {
  requestPort(): Promise<SimulatedPort>;
  getPorts(): Promise<SimulatedPort[]>;
}

export interface SerialStandIn {
  serial: SimulatedSerial;
  deliver(portId: string, chunk: string): void;
  unplug(portId: string): void;
}

/**
 * The browser's serial interface, answered by the Node side of the bench. It is serialised
 * into the page, so its body may reference nothing outside itself.
 */
export function createSerialStandIn(host: SerialHost): SerialStandIn {
  class StandInPort extends EventTarget implements SimulatedPort {
    readable: ReadableStream<Uint8Array> | null = null;
    writable: WritableStream<Uint8Array> | null = null;
    isUnplugged = false;
    private controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    private writer: WritableStreamDefaultController | null = null;

    constructor(
      private readonly portId: string,
      private readonly ids: PortIds,
    ) {
      super();
    }

    open(_options: unknown): Promise<void> {
      if (this.isUnplugged) {
        return Promise.reject(new DOMException("The device has been lost.", "NetworkError"));
      }
      if (this.readable !== null) {
        return Promise.reject(new DOMException("The port is already open.", "InvalidStateError"));
      }

      this.readable = new ReadableStream<Uint8Array>({
        start: (controller) => {
          this.controller = controller;
        },
      });
      this.writable = new WritableStream<Uint8Array>({
        start: (controller) => {
          this.writer = controller;
        },
        write: (chunk) =>
          host.write(this.portId, Array.from(chunk, (byte) => String.fromCharCode(byte)).join("")),
      });
      return host.open(this.portId);
    }

    close(): Promise<void> {
      this.readable = null;
      this.writable = null;
      this.controller = null;
      this.writer = null;
      return Promise.resolve();
    }

    forget(): Promise<void> {
      return Promise.resolve();
    }

    getInfo() {
      return this.ids;
    }

    receive(chunk: string): void {
      this.controller?.enqueue(Uint8Array.from(chunk, (byte) => byte.charCodeAt(0)));
    }

    lose(): void {
      this.isUnplugged = true;
      const lost = new DOMException("The device has been lost.", "NetworkError");
      this.controller?.error(lost);
      this.writer?.error(lost);
      this.controller = null;
      this.writer = null;
    }
  }

  const ports = new Map<string, StandInPort>();

  class StandInSerial extends EventTarget implements SimulatedSerial {
    async requestPort(): Promise<SimulatedPort> {
      const chosen = await host.requestPort();
      if (chosen === null) {
        throw new DOMException("No port selected by the user.", "NotFoundError");
      }

      const { portId, ids } = chosen;
      const known = ports.get(portId);
      if (known !== undefined && !known.isUnplugged) {
        return known;
      }

      const port = new StandInPort(portId, ids);
      ports.set(portId, port);
      return port;
    }

    getPorts(): Promise<SimulatedPort[]> {
      return Promise.resolve([...ports.values()].filter((port) => !port.isUnplugged));
    }
  }

  const serial = new StandInSerial();

  function deliver(portId: string, chunk: string): void {
    ports.get(portId)?.receive(chunk);
  }

  function unplug(portId: string): void {
    const port = ports.get(portId);
    if (port === undefined) {
      return;
    }

    port.lose();

    // The real event is fired at the port and bubbles up to here, so its target is the port.
    const event = new Event("disconnect");
    Object.defineProperty(event, "target", { get: () => port });
    serial.dispatchEvent(event);
  }

  return { serial, deliver, unplug };
}

/** Installs the stand-in as `navigator.serial` before any page script runs. */
export function serialStandInScript(): string {
  return `(() => {
  const standIn = (${createSerialStandIn.toString()})({
    requestPort: () => window.serialBenchRequestPort(),
    open: (portId) => window.serialBenchOpen(portId),
    write: (portId, bytes) => window.serialBenchWrite(portId, bytes),
  });
  window.serialBench = standIn;
  Object.defineProperty(Navigator.prototype, "serial", {
    configurable: true,
    get: () => standIn.serial,
  });
})();`;
}
