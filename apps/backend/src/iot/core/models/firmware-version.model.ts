/** A firmware or version label as a device reports it, such as `1.10` or `ambyte-2`. */
export class FirmwareVersion {
  /**
   * Positive when `a` is the higher, comparing digit runs as numbers so 1.10 is above 1.9. Labels
   * those numbers call equal, such as 1.04 and 1.4, order by their text, so only identical labels
   * compare equal. No label is below every label, the empty one included.
   */
  static compare(a: string | null, b: string | null): number {
    if (a === null || b === null) {
      return Number(a !== null) - Number(b !== null);
    }
    return a.localeCompare(b, "en", { numeric: true }) || Number(a > b) - Number(a < b);
  }
}
