import type { BenchFlashResult } from "./bench-flash";

/** A flash that ended with a row that did not take its result, so the record is behind the unit. */
export class ResultNotRecorded extends Error {
  constructor(readonly result: BenchFlashResult) {
    super("A row did not take the flash's result");
    this.name = "ResultNotRecorded";
  }
}
