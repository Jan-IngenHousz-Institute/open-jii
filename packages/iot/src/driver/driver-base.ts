/**
 * Device driver interface - handles device-specific command/response patterns
 */
import type { DeviceIdentity, SensorFamily } from "../core/families.ts";
import type { ITransportAdapter } from "../transport/interface.ts";
import { CommandQueue } from "../utils/command-queue/command-queue.ts";
import { Emitter } from "../utils/emitter/emitter.ts";
import type { Logger } from "../utils/logger/logger.ts";
import { defaultLogger } from "../utils/logger/logger.ts";

/** Command execution result */
export interface CommandResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: Error;
  checksum?: string;
}

/** Per-call execution options */
export interface ExecuteOptions {
  /**
   * Override the response timeout (ms) for this command. When omitted the
   * driver picks a timeout itself (e.g. sized to a measurement protocol's
   * estimated runtime).
   */
  timeoutMs?: number;
  /**
   * False where the console answers nothing, so waiting for a reply would time out
   * on a healthy device. Only a driver that waits for a framed reply reads it.
   */
  expectReply?: boolean;
}

/** Abstract device driver interface */
export interface IDeviceDriver {
  /**
   * Initialize driver with a transport adapter.
   * May be async (e.g. to probe device capabilities during handshake).
   * Callers should always `await` the result.
   */
  initialize(transport: ITransportAdapter): void | Promise<void>;

  /** Execute a command and return the result */
  execute<T = unknown>(
    command: string | object,
    options?: ExecuteOptions,
  ): Promise<CommandResult<T>>;

  /** Get device information (battery, version, etc.) */
  getDeviceInfo?(): Promise<Record<string, unknown>>;

  /** Sensor family this driver speaks, when known. */
  readonly family?: SensorFamily;

  /** Fetch the device's structured identity (name, id, firmware, battery). */
  getDeviceIdentity?(): Promise<DeviceIdentity>;

  /**
   * Store a configuration document on the device. Present only on drivers
   * whose device family supports stored config (see DEVICE_TRANSPORT_SUPPORT).
   */
  setConfig?(config: {
    config: Record<string, unknown>;
    id?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void>;

  /**
   * Preemptively abort the in-flight command. Present only on drivers whose
   * firmware has a device-side abort (MultispeQ's `-1+`); callers must treat a
   * missing implementation as "nothing to abort" rather than an error.
   */
  cancel?(): Promise<void>;

  /** Cleanup and destroy driver */
  destroy(): Promise<void>;
}

export const REPLY_DATA_LOST = "The serial line lost data during the reply";

/** Default maximum receive buffer size (1 MB) before discarding data */
export const DEFAULT_MAX_BUFFER_SIZE = 1024 * 1024;

/**
 * Base class for device drivers.
 *
 * Provides common infrastructure that every driver needs:
 * - transport lifecycle (initialize / destroy / ensureInitialized)
 * - typed event emitter
 * - command queue (serializes execute() calls so responses are never mismatched)
 * - refusal of a reply the transport lost part of
 * - receive-buffer overflow protection
 *
 * Subclasses supply the `EventMap` type parameter for their own events.
 */
export abstract class DeviceDriver<
  EventMap extends Record<string, unknown> = Record<string, unknown>,
> implements IDeviceDriver
{
  protected transport?: ITransportAdapter;
  protected initialized = false;

  /** Sensor family this driver speaks; subclasses override. */
  readonly family: SensorFamily = "generic";

  /** Override to change the maximum receive buffer size per driver */
  protected maxBufferSize = DEFAULT_MAX_BUFFER_SIZE;

  /** Logger instance, injected via constructor, defaults to console */
  protected readonly log: Logger;

  /** Typed event emitter; subclasses emit/listen on their own event map */
  protected readonly emitter: Emitter<EventMap>;

  /** Serializes execute() calls so only one command is in-flight at a time */
  protected readonly commandQueue = new CommandQueue();

  private isReplyDamaged = false;

  /** From a restart command until the unit prints again, as a restart can break the line itself. */
  protected isRestarting = false;

  constructor(logger?: Logger) {
    this.log = logger ?? defaultLogger;
    this.emitter = new Emitter<EventMap>(this.log);
  }

  initialize(transport: ITransportAdapter): void | Promise<void> {
    this.transport = transport;
    this.initialized = true;
    transport.onDataLost?.(() => {
      this.isReplyDamaged ||= !this.isRestarting;
    });
  }

  /** What the line lost before this call belongs to no reply the running command waits for. */
  protected beginReply(): void {
    this.isReplyDamaged = false;
    this.isRestarting = false;
  }

  /**
   * Runs one exchange at a time. A reply that lost bytes can still parse, so it is refused, but
   * only once the exchange is over: its rest would otherwise land in the next one.
   */
  protected exchange<T>(run: () => Promise<T>): Promise<T> {
    return this.commandQueue.enqueue(async () => {
      this.beginReply();
      const reply = run();
      await reply.catch(() => undefined);

      if (this.isReplyDamaged) {
        throw this.dataLostError();
      }
      return reply;
    });
  }

  /** exchange() for a command that answers its failure rather than throwing it. */
  protected exchangeResult<T>(run: () => Promise<CommandResult<T>>): Promise<CommandResult<T>> {
    return this.exchange(run).catch((error: unknown) => ({
      success: false,
      error: error instanceof Error ? error : new Error(String(error)),
    }));
  }

  protected dataLostError(): Error {
    return new Error(REPLY_DATA_LOST);
  }

  abstract execute<T = unknown>(
    command: string | object,
    options?: ExecuteOptions,
  ): Promise<CommandResult<T>>;

  async destroy(): Promise<void> {
    this.emitter.removeAllListeners();
    if (this.transport) {
      await this.transport.disconnect();
    }
    this.initialized = false;
  }

  protected ensureInitialized(): void {
    if (!this.initialized || !this.transport) {
      throw new Error("Driver not initialized. Call initialize() first.");
    }
  }

  /** Listen to driver events */
  on<K extends keyof EventMap>(event: K, listener: (data: EventMap[K]) => void): void {
    this.emitter.on(event, listener);
  }

  /** Remove event listener */
  off<K extends keyof EventMap>(event: K, listener: (data: EventMap[K]) => void): void {
    this.emitter.off(event, listener);
  }
}
