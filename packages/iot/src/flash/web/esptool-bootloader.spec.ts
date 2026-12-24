import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SerialPort } from "../../transport/web/serial.ts";
import { FLASH_FAMILY_SPECS } from "../flash-families.ts";
import { FlashPlan } from "../flash-plan.ts";
import type { FlashImage } from "../flash-plan.ts";
import { EsptoolBootloader } from "./esptool-bootloader.ts";

const esptool = vi.hoisted(() => {
  const calls: string[] = [];
  const state = { chipName: "ESP32-C3", md5: new Map<number, string>() };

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
    writeFlash(options: {
      fileArray: { address: number }[];
      reportProgress: (index: number, written: number, total: number) => void;
    }) {
      calls.push(`write ${options.fileArray.map((file) => file.address.toString(16)).join(",")}`);
      options.reportProgress(0, 1, 1);
      return Promise.resolve();
    }
    flashMd5sum(addr: number, size: number) {
      calls.push(`md5 ${addr.toString(16)} ${size}`);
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

const portOf = (usbVendorId: number, usbProductId: number): SerialPort => ({
  readable: null,
  writable: null,
  open: () => Promise.resolve(),
  close: () => Promise.resolve(),
  getInfo: () => ({ usbVendorId, usbProductId }),
  setSignals: () => Promise.resolve(),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
});

/** The chip's own USB, and the CH9102 an Ambit's bench adapter carries. */
const usbJtagPort = () => portOf(0x303a, 0x1001);
const bridgePort = () => portOf(0x1a86, 0x55d4);

const asciiHex = (text: string) =>
  Array.from(text, (char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("");

const ambitPlan = () =>
  FlashPlan.for("ambit", [
    image("bootloader.bin", 0x0, 13248),
    image("partitions.bin", 0x8000, 3072),
    image("boot_app0.bin", 0xe000, 8192),
    image("ambit-fw-v1.4.0.bin", 0x10000, 4099),
  ]);

const ambytePlan = () =>
  FlashPlan.for("ambyte", [
    image("bootloader.bin", 0x0, 21072),
    image("partition-table.bin", 0x8000, 3072),
    image("nvs.bin", 0x9000, 0x6000),
    image("ota_data_initial.bin", 0xf000, 8192),
    image("ambyte-iot.bin", 0x20000, 40000),
  ]);

const ambit = () => new EsptoolBootloader(bridgePort(), FLASH_FAMILY_SPECS.ambit);

beforeEach(() => {
  esptool.calls.length = 0;
  esptool.state.chipName = "ESP32-C3";
  esptool.state.md5.clear();
});

describe("EsptoolBootloader", () => {
  it("talks to an Ambit's ROM: classic reset in at 115200, SPI attach, no stub, RTS pulse out", async () => {
    const bootloader = ambit();

    const unit = await bootloader.connect();
    await bootloader.write(ambitPlan(), () => undefined);
    await bootloader.leave();
    await bootloader.close();

    expect(unit).toEqual({ chip: "ESP32-C3", mac: "94:a9:90:1c:2b:3d" });
    expect(esptool.calls.filter((call) => !call.startsWith("reg "))).toEqual([
      "loader 115200",
      "detect default_reset",
      "attach 0",
      "write 0,8000,e000,10000",
      "custom-reset D0|R1|W100|R0",
      "disconnect",
    ]);
  });

  it("decodes a ROM MD5 reply, which arrives as 32 ASCII hex characters", async () => {
    const digest = "0123456789abcdef0123456789abcdef";
    esptool.state.md5.set(0x8000, asciiHex(digest));
    const bootloader = ambit();
    await bootloader.connect();

    expect(await bootloader.regionMd5(0x8000, 3072)).toBe(digest);
    expect(esptool.calls).toContain("md5 8000 3072");
  });

  it("enters a MiniPAR, which is on its own USB, with the USB reset", async () => {
    await new EsptoolBootloader(usbJtagPort(), FLASH_FAMILY_SPECS.minipar).identify();

    expect(esptool.calls).toEqual(["loader 115200", "detect usb_reset"]);
  });

  it("leaves the watchdogs alone behind a bridge, as Python esptool does", async () => {
    await ambit().connect();

    expect(esptool.calls).toEqual(["loader 115200", "detect default_reset", "attach 0"]);
  });

  it("disables both watchdogs over USB Serial/JTAG before attaching the flash", async () => {
    await new EsptoolBootloader(usbJtagPort(), FLASH_FAMILY_SPECS.ambit).connect();

    expect(esptool.calls.filter((call) => call.startsWith("reg "))).toEqual([
      "reg 0x600080a8=0x50d83aa1",
      "reg 0x60008090=0x0",
      "reg 0x600080a8=0x0",
      "reg 0x600080b0=0x8f1d312a",
      "reg 0x600080ac=0x80000000",
      "reg 0x600080b0=0x0",
    ]);
    expect(esptool.calls.indexOf("reg 0x60008090=0x0")).toBeLessThan(
      esptool.calls.indexOf("attach 0"),
    );
  });

  it("reports another chip without touching its registers or its flash", async () => {
    esptool.state.chipName = "ESP32-S3";

    const unit = await ambit().connect();

    expect(unit.chip).toBe("ESP32-S3");
    expect(esptool.calls).toEqual(["loader 115200", "detect default_reset"]);
  });

  it("identifies a unit by its chip and MAC without touching its registers or its flash", async () => {
    const bootloader = ambit();

    const unit = await bootloader.identify();
    await bootloader.leave();
    await bootloader.close();

    expect(unit).toEqual({ chip: "ESP32-C3", mac: "94:a9:90:1c:2b:3d" });
    expect(esptool.calls).toEqual([
      "loader 115200",
      "detect default_reset",
      "custom-reset D0|R1|W100|R0",
      "disconnect",
    ]);
  });

  it("leaves another family's chip by that chip's watchdog, not the Ambit's RTS pulse", async () => {
    esptool.state.chipName = "ESP32-S3";
    const bootloader = ambit();

    await bootloader.connect();
    await bootloader.leave();

    expect(esptool.calls.slice(2)).toEqual([
      "reg 0x600080b0=0x50d83aa1",
      "reg 0x6000809c=0x7d0",
      "reg 0x60008098=0xd0000102",
      "reg 0x600080b0=0x0",
    ]);
  });

  it("leaves a chip with no known watchdog by the family's RTS pulse", async () => {
    esptool.state.chipName = "ESP32";
    const bootloader = ambit();

    await bootloader.connect();
    await bootloader.leave();

    expect(esptool.calls.slice(2)).toEqual(["custom-reset D0|R1|W100|R0"]);
  });

  it("runs an Ambyte's stub at its baud rate and leaves through the watchdog", async () => {
    esptool.state.chipName = "ESP32-S3";
    const bootloader = new EsptoolBootloader(usbJtagPort(), FLASH_FAMILY_SPECS.ambyte);

    await bootloader.connect();
    await bootloader.write(ambytePlan(), () => undefined);
    await bootloader.leave();

    expect(esptool.calls).toContain("stub");
    expect(esptool.calls).toContain("baud");
    expect(esptool.calls).toContain("write 0,8000,9000,f000,20000");
    expect(esptool.calls.slice(-4)).toEqual([
      "reg 0x600080b0=0x50d83aa1",
      "reg 0x6000809c=0x7d0",
      "reg 0x60008098=0xd0000102",
      "reg 0x600080b0=0x0",
    ]);
  });

  it("reports write progress by image name", async () => {
    const progress: string[] = [];
    const bootloader = ambit();
    await bootloader.connect();

    await bootloader.write(ambitPlan(), (entry) => progress.push(entry.image));

    expect(progress).toEqual(["bootloader.bin"]);
  });
});
