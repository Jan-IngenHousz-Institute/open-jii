import type { BootloaderUnit, FlashBootloader, FlashPlan, FlashProgress } from "@repo/iot";
import { Md5 } from "@repo/iot";

/** Answers the bootloader exchanges a flash sends, over a flash memory it keeps itself. */
export class FakeAmbitBootloader implements FlashBootloader {
  readonly calls: string[] = [];
  readonly memory = new Map<number, Uint8Array>();
  unit: BootloaderUnit = { chip: "ESP32-C3", mac: "94:a9:90:1c:2b:3d" };
  isSilent = false;
  corruptsAt: number | undefined;

  constructor(partitionTable: Uint8Array) {
    this.memory.set(0x8000, partitionTable);
  }

  /** Whether any exchange wrote to the unit's flash. */
  get hasWritten(): boolean {
    return this.calls.some((call) => call.startsWith("write"));
  }

  identify(): Promise<BootloaderUnit> {
    this.calls.push("identify");
    return this.answer();
  }

  connect(): Promise<BootloaderUnit> {
    this.calls.push("connect");
    return this.answer();
  }

  regionMd5(offset: number, size: number): Promise<string> {
    this.calls.push(`md5 ${offset.toString(16)}`);
    const region = new Uint8Array(size).fill(0xff);
    region.set((this.memory.get(offset) ?? new Uint8Array()).subarray(0, size));
    return Promise.resolve(Md5.hex(region));
  }

  write(plan: FlashPlan, onProgress: (progress: FlashProgress) => void): Promise<void> {
    this.calls.push(`write ${plan.images.map((entry) => entry.offset.toString(16)).join(",")}`);

    for (const entry of plan.images) {
      const written = Uint8Array.from(entry.data);
      if (entry.offset === this.corruptsAt) {
        written[0] ^= 0xff;
      }
      this.memory.set(entry.offset, written);
      onProgress({ image: entry.name, written: written.length, total: written.length });
    }

    return Promise.resolve();
  }

  leave(): Promise<void> {
    this.calls.push("leave");
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.calls.push("close");
    return Promise.resolve();
  }

  private answer(): Promise<BootloaderUnit> {
    return this.isSilent
      ? Promise.reject(new Error("Failed to connect with the device"))
      : Promise.resolve(this.unit);
  }
}
