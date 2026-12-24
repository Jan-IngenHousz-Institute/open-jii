/** The browser's list of ports or devices was closed without a choice. */
export class ChooserClosedError extends Error {
  constructor() {
    super("The browser's list was closed without a choice");
    this.name = "ChooserClosedError";
  }

  /**
   * What a rejected `requestPort` or `requestDevice` stands for. Only for those two: opening a
   * Bluetooth device rejects with the same `NotFoundError` when it lacks the service asked for.
   */
  static from(error: unknown): unknown {
    const isClosed = error instanceof DOMException && error.name === "NotFoundError";
    return isClosed ? new ChooserClosedError() : error;
  }
}
