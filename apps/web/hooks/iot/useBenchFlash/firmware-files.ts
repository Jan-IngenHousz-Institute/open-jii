import { orpcClient } from "@/lib/orpc";
import type { BenchFlashFamily } from "@/util/firmware-family";

/** A release's files as the platform passes them through, each asked for once however many units take it. */
export class FirmwareFiles {
  private readonly reads = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

  read(family: BenchFlashFamily, tag: string, asset: string): Promise<Uint8Array<ArrayBuffer>> {
    const key = [family, tag, asset].join("/");
    const held = this.reads.get(key);
    if (held !== undefined) {
      return held;
    }

    const read = FirmwareFiles.download(family, tag, asset);
    this.reads.set(key, read);
    // Asked for again after a failure, so one lost answer does not refuse every unit after it.
    read.catch(() => this.reads.delete(key));
    return read;
  }

  private static async download(
    family: BenchFlashFamily,
    tag: string,
    asset: string,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const file = await orpcClient.iot.downloadIotFirmwareAsset({ family, version: tag, asset });
    return new Uint8Array(await file.arrayBuffer());
  }
}
