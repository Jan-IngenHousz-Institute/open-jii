import type { AppError, Result } from "../../../common/utils/fp-utils";
import type { DeviceReads } from "./device-reads.port";

export const IOT_SERVING_STORE_PORT = Symbol("IOT_SERVING_STORE_PORT");

/** A device's reads from the serving store, in the shapes warehouse reads come in. */
export interface ServingStorePort extends DeviceReads {
  /** False in an environment without a store, which reads from the warehouse instead. */
  isConfigured(): boolean;

  /**
   * Whether a reload has written device events. Only a reload brings the events from before their
   * feed began, so until then a device's sessions and uptime read empty, without an error.
   */
  hasDeviceEventsLoaded(): Promise<Result<boolean>>;

  /**
   * Whether a failure is one the store's read returned. A request also reads Postgres, whose
   * failure the warehouse could not answer either.
   */
  isStoreFailure(error: AppError): boolean;

  /**
   * Runs `read` with every store read it sends bound to `signal`: once that aborts, the store stops
   * the reads still running, and none is sent after.
   */
  readUntil<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T>;
}
