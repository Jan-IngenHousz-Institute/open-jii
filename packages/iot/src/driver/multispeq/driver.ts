/**
 * MultispeQ Driver Implementation
 *
 * MultispeQ devices communicate via Bluetooth Classic or USB Serial.
 * Commands are sent as strings (or JSON) terminated with \r\n.
 * Responses are newline-terminated with an 8-char checksum before the newline.
 */
import type { DeviceIdentity, SensorFamily } from "../../core/families.ts";
import type { ITransportAdapter } from "../../transport/interface.ts";
import {
  tryParseJson,
  extractChecksum,
  addLineEnding,
  removeLineEnding,
} from "../../utils/framing/framing.ts";
import type { Logger } from "../../utils/logger/logger.ts";
import { DeviceDriver } from "../driver-base.ts";
import type { CommandResult, ExecuteOptions } from "../driver-base.ts";
import { MULTISPEQ_BAD_COMMAND, MULTISPEQ_COMMANDS, MULTISPEQ_CONSOLE } from "./commands.ts";
import type { MultispeqTransportConfig } from "./config.ts";
import { MULTISPEQ_FRAMING } from "./config.ts";
import type {
  MultispeqStreamEvents,
  MultispeqCommandResult,
  MultispeqDeviceInfo,
} from "./interface.ts";
import { resolveCommandTimeoutMs } from "./multispeq-protocol-estimator.ts";
import { serializeMeasurement } from "./serialize.ts";

function settle(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The firmware prints these replies as one JSON object and ends on its closing brace. */
const BRACE_ENDED_COMMANDS: ReadonlySet<string> = new Set([
  MULTISPEQ_COMMANDS.DEVICE_INFO,
  MULTISPEQ_COMMANDS.PRINT_MEMORY,
]);

function endsOnBrace(command: string | object): boolean {
  return typeof command === "string" && BRACE_ENDED_COMMANDS.has(command);
}

/** A quoted string, or what the firmware prints for a number it does not have: `nan`, `-nan`, `inf`. */
const STRING_OR_NO_NUMBER = /"(?:[^"\\]|\\.)*"|-?\b(?:nan|inf)\b/gi;

/** The reply as JSON, with null for a number the firmware printed no value for; else the reply itself. */
function parseReply(reply: string): unknown {
  const json = reply.replace(STRING_OR_NO_NUMBER, (token) =>
    token.startsWith('"') ? token : "null",
  );
  const parsed = tryParseJson(json);
  const isText = parsed === json;
  return isText ? reply : parsed;
}

function throwIfRejected(reply: unknown): void {
  if (typeof reply === "string" && reply.startsWith(MULTISPEQ_BAD_COMMAND)) {
    const command = reply.slice(MULTISPEQ_BAD_COMMAND.length).trim();
    throw new Error(`MultispeQ rejected the command: ${command}`);
  }
}

/**
 * MultispeQ device driver
 * Implements the MultispeQ device communication with checksums and JSON framing
 */
export class MultispeqDriver extends DeviceDriver<MultispeqStreamEvents> {
  override readonly family: SensorFamily = "multispeq";

  private dataBuffer: string[] = [];
  private readingBraceEnded = false;
  private optionalLineEnding = false;
  private bufferLength = 0;

  /** Base response timeout (ms) used for short console commands. */
  private readonly defaultTimeout: number;

  /** Aborts the in-flight waitForResponse(), if any. Set while a command waits. */
  private pendingAbort?: () => void;

  constructor(logger?: Logger, config?: Pick<MultispeqTransportConfig, "timeout">) {
    super(logger);
    this.defaultTimeout = config?.timeout ?? MULTISPEQ_FRAMING.DEFAULT_TIMEOUT;
  }

  initialize(transport: ITransportAdapter): void {
    void super.initialize(transport);

    // Set up transport data handler
    transport.onDataReceived((data) => this.handleDataReceived(data));
  }

  private handleDataReceived(data: string): void {
    if (this.optionalLineEnding) {
      this.optionalLineEnding = data === "\r";
      data = data.replace(/^\r?\n/, "");
      if (!data || this.optionalLineEnding) return;
    }
    // Buffer data until we receive a complete message (ends with newline)
    this.dataBuffer.push(data);

    this.log.debug("rx chunk", {
      chars: data.length,
      buffered: this.bufferLength + data.length,
    });

    // Guard against unbounded buffer growth from malformed/chatty devices
    this.bufferLength += data.length;
    if (this.bufferLength > this.maxBufferSize) {
      this.log.error("MultispeQ receive buffer exceeded max size, discarding data");
      void this.emitter.emit("bufferOverflow", { discardedBytes: this.bufferLength });
      this.dataBuffer = [];
      this.bufferLength = 0;
      return;
    }

    if (!data.endsWith("\n")) {
      if (!this.readingBraceEnded || !data.trimEnd().endsWith("}")) return;
      const parsed = parseReply(this.dataBuffer.join(""));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      this.optionalLineEnding = true;
    }

    // Process complete message
    const fullData = this.dataBuffer.join("");
    this.dataBuffer = [];
    this.bufferLength = 0;

    const cleanData = removeLineEnding(fullData);

    // Only extract checksum if the data portion (without last 8 chars) is valid JSON.
    // Plain text responses like "MultispeQ Ready" don't have checksums.
    const { data: possibleJson, checksum: possibleChecksum } = extractChecksum(
      cleanData,
      MULTISPEQ_FRAMING.CHECKSUM_LENGTH,
    );
    const parsed = parseReply(possibleJson);
    const hasChecksum = parsed !== possibleJson; // parseReply returns the original string if parsing fails

    const parsedData = hasChecksum ? parsed : parseReply(cleanData);
    const checksum = hasChecksum ? possibleChecksum : undefined;

    this.log.debug("rx complete", { chars: cleanData.length, checksum: checksum ?? "none" });

    // Emit response event
    void this.emitter.emit("receivedReplyFromDevice", {
      data: parsedData,
      checksum,
    });
  }

  async execute<T = unknown>(
    command: string | object,
    options?: ExecuteOptions,
  ): Promise<CommandResult<T>> {
    this.ensureInitialized();

    const timeoutMs =
      options?.timeoutMs ??
      (endsOnBrace(command)
        ? MULTISPEQ_FRAMING.BRACE_ENDED_TIMEOUT
        : resolveCommandTimeoutMs(command, this.defaultTimeout));

    const commandWithEnding =
      typeof command === "string"
        ? addLineEnding(command, MULTISPEQ_FRAMING.LINE_ENDING)
        : serializeMeasurement(command);
    // Serialize commands so responses are never mismatched
    return this.commandQueue.enqueue(async () => {
      const startedAt = Date.now();
      try {
        // Send command
        this.readingBraceEnded = endsOnBrace(command);

        if (!this.transport) {
          throw new Error("Transport not initialized");
        }

        this.log.debug("tx", { chars: commandWithEnding.length, timeoutMs });
        // Resync barrier: drop any bytes still buffered from a previous command
        // (e.g. a partial frame left by one that timed out or was cancelled)
        // before sending this one. Commands are serialized, so whatever is
        // buffered now necessarily predates this send — letting it linger would
        // fuse a stale fragment onto this command's reply and return wrong data
        // to the next queued execute(). See OJD-1565.
        this.dataBuffer = [];
        this.bufferLength = 0;

        if (options?.expectReply === false) {
          await this.writeUnanswered(commandWithEnding);
          return { success: true };
        }

        // Start listening before the write, not after it. send() resolves when the
        // writer takes the bytes, which can be later than the board's answer; a reply
        // emitted with nobody waiting is dropped for good, and the command then times
        // out and puts the cancel switch on the wire behind a write that worked.
        const pending = this.waitForResponse(timeoutMs);
        void pending.catch(() => undefined);

        try {
          await this.transport.send(commandWithEnding);
        } catch (error) {
          this.pendingAbort?.();
          throw error;
        }

        const response = await pending;
        throwIfRejected(response.data);

        this.log.debug("command completed", { elapsedMs: Date.now() - startedAt, timeoutMs });
        return {
          success: true,
          data: response.data as T,
          checksum: response.checksum,
        };
      } catch (error) {
        this.log.warn("command failed", {
          elapsedMs: Date.now() - startedAt,
          err: error instanceof Error ? error.message : String(error),
        });
        return {
          success: false,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
    });
  }

  /**
   * A console write the firmware answers only to refuse it. Waiting for a reply would time out
   * on a healthy device and send the cancel switch behind the command.
   */
  private async writeUnanswered(command: string): Promise<void> {
    const replies: unknown[] = [];
    const keepReply = (reply: MultispeqCommandResult) => {
      replies.push(reply.data);
    };
    this.emitter.on("receivedReplyFromDevice", keepReply);

    try {
      await this.transport?.send(command);
      await settle(MULTISPEQ_FRAMING.SILENT_WRITE_SETTLE_MS);
    } finally {
      this.emitter.off("receivedReplyFromDevice", keepReply);
      // Anything else the board emitted is dropped at a known point. A reply slower than the
      // settle still lands in the next command's window, which no timeout can catch for a
      // write nobody waits on.
      this.dataBuffer = [];
      this.bufferLength = 0;
    }

    replies.forEach(throwIfRejected);
  }

  async getDeviceInfo(): Promise<MultispeqDeviceInfo> {
    // What a board without device_info still answers: its battery line and its hello name.
    const batteryResult = await this.execute<string>(MULTISPEQ_COMMANDS.BATTERY, {
      timeoutMs: MULTISPEQ_FRAMING.IDENTITY_TIMEOUT,
    });
    const helloResult = await this.execute<string>(MULTISPEQ_COMMANDS.HELLO, {
      timeoutMs: MULTISPEQ_FRAMING.IDENTITY_TIMEOUT,
    });

    const info: MultispeqDeviceInfo = {};

    if (batteryResult.success && typeof batteryResult.data === "string") {
      const batteryStr = batteryResult.data.replace("battery:", "");
      const battery = parseInt(batteryStr, 10);
      if (!isNaN(battery)) {
        info.device_battery = battery;
      }
    }

    if (helloResult.success && typeof helloResult.data === "string") {
      info.device_name = helloResult.data;
    }

    return info;
  }

  /**
   * Structured identity via `device_info` (JSON: name, version, id, battery,
   * firmware); falls back to the battery+hello probe on older firmware.
   */
  async getDeviceIdentity(): Promise<DeviceIdentity> {
    // Identity runs during connect; never let it hang on the 60s console default.
    const result = await this.execute<Record<string, unknown>>(MULTISPEQ_COMMANDS.DEVICE_INFO, {
      timeoutMs: MULTISPEQ_FRAMING.IDENTITY_TIMEOUT,
    });
    if (
      result.success &&
      result.data &&
      typeof result.data === "object" &&
      !Array.isArray(result.data)
    ) {
      const data = result.data;
      const batteryRaw = data.device_battery;
      const battery =
        typeof batteryRaw === "number"
          ? batteryRaw
          : typeof batteryRaw === "string"
            ? parseInt(batteryRaw, 10)
            : NaN;
      const fw = data.device_firmware;
      return {
        family: this.family,
        name: typeof data.device_name === "string" ? data.device_name : undefined,
        deviceId: typeof data.device_id === "string" ? data.device_id : undefined,
        firmwareVersion: typeof fw === "string" ? fw : typeof fw === "number" ? `${fw}` : undefined,
        batteryPercent: isNaN(battery) ? undefined : battery,
        raw: data,
      };
    }

    const info = await this.getDeviceInfo();
    return {
      family: this.family,
      name: typeof info.device_name === "string" ? info.device_name : undefined,
      deviceId: info.device_id,
      batteryPercent: info.device_battery,
      raw: info,
    };
  }

  private waitForResponse(timeoutMs: number): Promise<MultispeqCommandResult> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timeout);
        this.emitter.off("receivedReplyFromDevice", handler);
        this.pendingAbort = undefined;
        this.readingBraceEnded = false;
      };

      const timeout = setTimeout(() => {
        cleanup();
        this.log.warn("response timeout, sending cancel", { timeoutMs });
        // On timeout the device may still be running a long protocol. Without
        // an explicit cancel it keeps the actinic light on and eventually
        // drops the connection (OJD-1565). Best-effort abort so it returns to
        // idle; we still reject this command as timed out.
        this.sendCancel();
        reject(new Error("Command timeout"));
      }, timeoutMs);

      const handler = (payload: MultispeqCommandResult) => {
        cleanup();
        resolve(payload);
      };

      // Let cancel() abort this wait. The device-side abort (`-1+`) is sent by
      // cancel() itself so it reaches the device immediately, bypassing the
      // command queue.
      this.pendingAbort = () => {
        cleanup();
        reject(new Error("Command cancelled"));
      };

      this.emitter.once("receivedReplyFromDevice", handler);
    });
  }

  /** Best-effort `-1+` cancel switch to the device. */
  private sendCancel(): void {
    this.transport
      ?.send(addLineEnding(MULTISPEQ_CONSOLE.CANCEL, MULTISPEQ_FRAMING.LINE_ENDING))
      .catch(() => undefined);
  }

  /**
   * Abort the in-flight command: send `-1+` to the device immediately
   * (bypassing the command queue so it reaches a long-running protocol) and
   * reject the pending execute() with "Command cancelled". No-op when idle —
   * importantly, this avoids emitting a stray `-1+` whose ack could be
   * mismatched to a later command.
   */
  async cancel(): Promise<void> {
    const abort = this.pendingAbort;
    if (!abort) return;
    this.log.debug("cancel: aborting in-flight command");
    this.pendingAbort = undefined;
    this.sendCancel();
    abort();
    await Promise.resolve();
  }

  async destroy(): Promise<void> {
    // Abort any in-flight command so it rejects immediately instead of hanging
    // until its (possibly multi-minute) timeout after the transport is gone —
    // e.g. the device disconnects mid-measurement. Without this the pending
    // execute() waits the full budget, so the UI looks "still measuring" long
    // after the device left (OJD-1565).
    const abort = this.pendingAbort;
    this.pendingAbort = undefined;
    abort?.();
    this.dataBuffer = [];
    this.bufferLength = 0;
    await super.destroy();
  }
}
