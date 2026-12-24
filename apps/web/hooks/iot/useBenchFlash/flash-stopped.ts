import type { BenchFlashFailure } from "./bench-flash";

/** Ends a check or a session where it is, with the failure the device action record keeps. */
export class FlashStopped extends Error {
  constructor(readonly failure: BenchFlashFailure) {
    super(failure.code);
    this.name = "FlashStopped";
  }
}
