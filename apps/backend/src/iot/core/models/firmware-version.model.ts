/** A firmware or version label as a device reports it, such as `1.10` or `ambyte-2`. */
export class FirmwareVersion {
  /** Positive when `a` is the higher, comparing digit runs as numbers so 1.10 is above 1.9; no label is lowest. */
  static compare(a: string | null, b: string | null): number {
    return (a ?? "").localeCompare(b ?? "", "en", { numeric: true });
  }
}
