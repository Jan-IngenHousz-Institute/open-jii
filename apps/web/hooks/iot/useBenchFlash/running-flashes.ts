import type { SerialPort } from "@repo/iot/transport/web";

/** A flash holds the port a page was about to open, so its unit was left alone. */
export class PortFlashingError extends Error {
  constructor() {
    super("A flash is running on this port");
    this.name = "PortFlashingError";
  }
}

/** A flash's hold on its unit, which may come back from a restart on another port. */
export interface PortHolder {
  uses(port: SerialPort): boolean;
}

/**
 * The flashes that run, on whichever page they were started. One goes on when its page is left, so
 * a page asks here before it opens a port, without loading what a flash itself needs.
 */
export class RunningFlashes {
  private static readonly holders = new Set<PortHolder>();

  static add(holder: PortHolder): void {
    RunningFlashes.holders.add(holder);
  }

  static remove(holder: PortHolder): void {
    RunningFlashes.holders.delete(holder);
  }

  /** Whether a flash still runs on a port, from its first contact to the unit's last check. */
  static isOn(port: SerialPort): boolean {
    return [...RunningFlashes.holders].some((holder) => holder.uses(port));
  }
}
