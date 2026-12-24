import { AwsError } from "./aws-error.ts";

/**
 * The SDK waits less than this over all its own attempts, so a caller sees the throttling and not
 * a slow success.
 */
export const SHORTEST_THROTTLE_SECONDS = 10;

/** Refuses job calls for a while, the way AWS does past its rate limits. */
export class Throttle {
  private until = 0;

  start(seconds: number): Date {
    this.until = Date.now() + seconds * 1000;
    return new Date(this.until);
  }

  stop(): void {
    this.until = 0;
  }

  check(): void {
    if (Date.now() < this.until) {
      throw new AwsError("ThrottlingException", "Rate exceeded");
    }
  }
}
