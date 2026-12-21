import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SerialPort } from "../../transport/web/serial.ts";
import { FlashPlan } from "../flash-plan.ts";
import type { FlashImage } from "../flash-plan.ts";
import { Md5 } from "../md5.ts";
import { EsptoolFlasher, FlashSessionError } from "./esptool-flasher.ts";

const esptool = vi.hoisted(() => {
  const calls: string[] = [];
  const state = { chipName: "ESP32-C3", isStub: false, md5: new Map<number, string>() };

  class Transport {
    baudrate = 115200;
    constructor(readonly device: unknown) {}
    disconnect() {
      calls.push("disconnect");
      return Promise.resolve();
    }
  }

  class CustomReset {
    constructor(
      readonly transport: unknown,
      readonly sequence: string,
    ) {}
    reset() {
      calls.push(`custom-reset ${this.sequence}`);
      return Promise.resolve();
    }
  }

  class ESPLoader {
    transport: Transport;
    IS_STUB = false;
    chip = {
      get CHIP_NAME() {
        return state.chipName;
      },
      readMac: () => Promise.resolve("94:a9:90:1c:2b:3d"),
    };
    constructor(options: { transport: Transport; baudrate: number }) {
      this.transport = options.transport;
      calls.push(`loader ${options.baudrate}`);
    }
    detectChip(mode: string) {
      calls.push(`detect ${mode}`);
      return Promise.resolve();
    }
    runStub() {
      this.IS_STUB = true;
      calls.push("stub");
      return Promise.resolve();
    }
    changeBaud() {
      calls.push("baud");
      return Promise.resolve();
    }
    flashSpiAttach(arg: number) {
      calls.push(`attach ${arg}`);
      return Promise.resolve();
    }
    readReg() {
      return Promise.resolve(0);
    }
    writeReg(addr: number, value: number) {
      calls.push(`reg 0x${addr.toString(16)}=0x${value.toString(16)}`);
      return Promise.resolve();
    }
    writeFlash(options: { fileArray: { address: number }[] }) {
      calls.push(`write ${options.fileArray.map((file) => file.address.toString(16)).join(",")}`);
      return Promise.resolve();
    }
    flashMd5sum(addr: number) {
      return Promise.resolve(state.md5.get(addr) ?? "");
    }
    after(mode: string) {
      calls.push(`after ${mode}`);
      return Promise.resolve();
    }
  }

  return { calls, state, Transport, CustomReset, ESPLoader };
});

vi.mock("esptool-js", () => ({
  Transport: esptool.Transport,
  CustomReset: esptool.CustomReset,
  ESPLoader: esptool.ESPLoader,
}));

const image = (name: string, offset: number, length: number): FlashImage => ({
  name,
  offset,
  data: new Uint8Array(length).fill(offset % 251),
});

const usbJtagPort = (): SerialPort => ({
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
});

const asciiHex = (text: string) =>
  Array.from(text, (char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");

const miniparPlan = () =>
  FlashPlan.for("minipar", [
    image("bootloader.bin", 0x0, 13248),
    image("partitions.bin", 0x8000, 3072),
    image("firmware.bin", 0x10000, 4099),
  ]);

const ambytePlan = () =>
  FlashPlan.for("ambyte", [
    image("bootloader.bin", 0x0, 21072),
    image("partition-table.bin", 0x8000, 3072),
    image("nvs.bin", 0x9000, 0x6000),
    image("ota_data_initial.bin", 0xf000, 8192),
    image("ambyte-iot.bin", 0x20000, 40000),
  ]);

/** The MD5 the chip would report for an image esptool-js padded to a word. */
const md5Of = (data: Uint8Array) => {
  const padded = new Uint8Array(Math.ceil(data.length / 4) * 4).fill(0xff);
  padded.set(data);
  return Md5.hex(padded);
};

beforeEach(() => {
  esptool.calls.length = 0;
  esptool.state.chipName = "ESP32-C3";
  esptool.state.md5.clear();
});

describe("EsptoolFlasher", () => {
  it("flashes a MiniPAR from the ROM: USB reset in, SPI attach, no stub, RTS pulse out", async () => {
    const plan = miniparPlan();
    for (const entry of plan.images) {
      esptool.state.md5.set(entry.offset, asciiHex(md5Of(entry.data)));
    }

    const outcome = await new EsptoolFlasher(usbJtagPort()).flash(plan);

    expect(esptool.calls.filter((call) => !call.startsWith("reg "))).toEqual([
      "loader 115200",
      "detect usb_reset",
      "attach 0",
      "write 0,8000,10000",
      "custom-reset R1|W100|R0",
      "disconnect",
    ]);
    expect(outcome.mac).toBe("94:A9:90:1C:2B:3D");
    expect(outcome.usedStub).toBe(false);
    expect(outcome.regions.every((region) => region.matches)).toBe(true);
  });

  it("decodes a ROM MD5 reply, which arrives as ASCII hex characters", async () => {
    const plan = miniparPlan();
    esptool.state.md5.set(0x0, asciiHex("0".repeat(32)));

    const outcome = await new EsptoolFlasher(usbJtagPort()).flash(plan);

    expect(outcome.regions[0]).toMatchObject({
      name: "bootloader.bin",
      reported: "0".repeat(32),
      matches: false,
    });
  });

  it("disables both watchdogs over USB Serial/JTAG before writing", async () => {
    await new EsptoolFlasher(usbJtagPort()).flash(miniparPlan());

    const registerWrites = esptool.calls.filter((call) => call.startsWith("reg "));
    expect(registerWrites).toEqual([
      "reg 0x600080a8=0x50d83aa1",
      "reg 0x60008090=0x0",
      "reg 0x600080a8=0x0",
      "reg 0x600080b0=0x8f1d312a",
      "reg 0x600080ac=0x80000000",
      "reg 0x600080b0=0x0",
    ]);
    expect(esptool.calls.indexOf("reg 0x60008090=0x0")).toBeLessThan(
      esptool.calls.findIndex((call) => call.startsWith("write ")),
    );
  });

  it("flashes an Ambyte's release and settings image in one session and leaves through the watchdog", async () => {
    esptool.state.chipName = "ESP32-S3";
    const plan = ambytePlan();
    for (const entry of plan.images) {
      esptool.state.md5.set(entry.offset, md5Of(entry.data));
    }

    const outcome = await new EsptoolFlasher(usbJtagPort()).flash(plan);

    expect(esptool.calls).toContain("stub");
    expect(esptool.calls).toContain("baud");
    expect(esptool.calls.filter((call) => call.startsWith("write "))).toEqual([
      "write 0,8000,9000,f000,20000",
    ]);
    expect(esptool.calls.slice(-5)).toEqual([
      "reg 0x600080b0=0x50d83aa1",
      "reg 0x6000809c=0x7d0",
      "reg 0x60008098=0xd0000102",
      "reg 0x600080b0=0x0",
      "disconnect",
    ]);
    expect(esptool.calls.some((call) => call.startsWith("custom-reset"))).toBe(false);
    expect(outcome.regions.every((region) => region.matches)).toBe(true);
  });

  it("enters with no reset when the boot button is held, and leaves by running user code", async () => {
    await new EsptoolFlasher(usbJtagPort()).flash(miniparPlan(), {
      entry: "boot-button",
      exit: "run-user-code",
    });

    expect(esptool.calls).toContain("detect no_reset");
    expect(esptool.calls).toContain("after soft_reset");
  });

  it("refuses to run user code from the stub", async () => {
    esptool.state.chipName = "ESP32-S3";

    await expect(
      new EsptoolFlasher(usbJtagPort()).flash(ambytePlan(), { exit: "run-user-code" }),
    ).rejects.toThrow(FlashSessionError);
    expect(esptool.calls).toEqual([]);
  });

  it("stops before writing when the chip is not the family's, and still hands the port back", async () => {
    esptool.state.chipName = "ESP32-S3";

    await expect(new EsptoolFlasher(usbJtagPort()).flash(miniparPlan())).rejects.toThrow(
      "the unit is an ESP32-S3, and a minipar is an ESP32-C3",
    );
    expect(esptool.calls.some((call) => call.startsWith("write "))).toBe(false);
    expect(esptool.calls[esptool.calls.length - 1]).toBe("disconnect");
  });
});
