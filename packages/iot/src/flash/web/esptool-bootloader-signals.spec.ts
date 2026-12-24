import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SerialOutputSignals, SerialPort } from "../../transport/web/serial.ts";
import { FLASH_FAMILY_SPECS } from "../flash-families.ts";
import { EsptoolBootloader } from "./esptool-bootloader.ts";

/** A port nobody answers on, keeping each change of its two lines with the time before it. */
class SignalPort extends EventTarget implements SerialPort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  readonly signals: string[] = [];
  private readonly lines = { dtr: false, rts: false };
  private changedAt = Date.now();

  constructor(
    private readonly usbVendorId: number,
    private readonly usbProductId: number,
  ) {
    super();
  }

  open(): Promise<void> {
    this.readable = new ReadableStream<Uint8Array>();
    this.writable = new WritableStream<Uint8Array>();
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.readable = null;
    this.writable = null;
    return Promise.resolve();
  }

  getInfo() {
    return { usbVendorId: this.usbVendorId, usbProductId: this.usbProductId };
  }

  setSignals({ dataTerminalReady, requestToSend }: SerialOutputSignals): Promise<void> {
    const { dtr, rts } = this.lines;
    this.lines.dtr = dataTerminalReady ?? dtr;
    this.lines.rts = requestToSend ?? rts;

    const isChanged = this.lines.dtr !== dtr || this.lines.rts !== rts;
    if (isChanged) {
      const waited = Date.now() - this.changedAt;
      this.signals.push(`+${waited} DTR=${this.on(this.lines.dtr)} RTS=${this.on(this.lines.rts)}`);
      this.changedAt = Date.now();
    }
    return Promise.resolve();
  }

  private on(asserted: boolean): string {
    return asserted ? "on" : "off";
  }
}

/** The USB to serial bridge of the Ambit's bench adapter, and an ESP32's own USB Serial/JTAG. */
const bridge = () => new SignalPort(0x1a86, 0x55d4);
const ownUsb = () => new SignalPort(0x303a, 0x1001);

const CLASSIC_ENTRY = ["DTR=off RTS=on", "+100 DTR=on RTS=off", "+50 DTR=off RTS=off"];
const USB_ENTRY = [
  "+100 DTR=on RTS=off",
  "+100 DTR=on RTS=on",
  "+0 DTR=off RTS=on",
  "+100 DTR=off RTS=off",
];
const APP_RESET = ["DTR=off RTS=on", "+100 DTR=off RTS=off"];

/** The first change of a sequence follows whatever wait came before it. */
const untimedStart = ([first, ...rest]: string[]) => [first.replace(/^\+\d+ /, ""), ...rest];

async function enter(port: SignalPort) {
  const bootloader = new EsptoolBootloader(port, FLASH_FAMILY_SPECS.ambit);
  const identified = bootloader.identify().catch(() => undefined);
  await vi.runAllTimersAsync();
  await identified;

  return bootloader;
}

async function leave(port: SignalPort) {
  const bootloader = await enter(port);
  const entered = port.signals.length;
  const left = bootloader.leave();
  await vi.runAllTimersAsync();
  await left;

  return port.signals.slice(entered);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EsptoolBootloader on a port's DTR and RTS lines", () => {
  it("enters an Ambit behind a bridge by holding reset, then the boot pin", async () => {
    const port = bridge();

    await enter(port);

    expect(untimedStart(port.signals.slice(0, 3))).toEqual(CLASSIC_ENTRY);
  });

  it("enters an Ambit on the chip's own USB with that peripheral's sequence", async () => {
    const port = ownUsb();

    await enter(port);

    expect(port.signals.slice(0, 4)).toEqual(USB_ENTRY);
  });

  it("resets an Ambit behind a bridge into its app with the boot pin released", async () => {
    const exit = await leave(bridge());

    expect(untimedStart(exit)).toEqual(APP_RESET);
  });

  it("resets an Ambit on the chip's own USB into its app", async () => {
    const exit = await leave(ownUsb());

    expect(untimedStart(exit)).toEqual(APP_RESET);
  });
});
