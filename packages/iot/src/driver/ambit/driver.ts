/**
 * Ambit driver: dual-mode serial session, like MiniPAR.
 *
 * Text console (string commands): the firmware has NO reply framing
 * (free-text lines, silent writers, no terminator), so replies are collected
 * until an RX quiet window elapses. The device light-sleeps after console
 * idle and prints a wake byte >127; `initialize()`/`ensureAwake()` poll hello
 * until the `NEW ... Ready` sentinel answers, as the factory bench does.
 *
 * JSON envelope (object/array commands): the firmware's openJII protocol
 * module runs measurements (`arrun`) sent as protocol JSON and replies one
 * envelope of `device_*` header fields plus a `sample` array, terminated by
 * the constant `7A1E3AA1` footer. The wake poll still runs first: a
 * protocol write must not race the sleep loop.
 *
 * Binary cmd 35 (`get_spec_raw`): the one reading that carries the tier-2 PAR,
 * sent as a frame of bytes on the same session and answered between 0xA1 and
 * 0xF0. It needs a transport that carries bytes as they are.
 */
import type { DeviceIdentity, SensorFamily } from "../../core/families.ts";
import type { ITransportAdapter } from "../../transport/interface.ts";
import {
  collectReply,
  parseOpenJiiEnvelope,
  parseOpenJiiTopLevelError,
} from "../../utils/framing/openjii-envelope.ts";
import type { RxCollectorHooks } from "../../utils/framing/openjii-envelope.ts";
import type { Logger } from "../../utils/logger/logger.ts";
import { DeviceDriver } from "../driver-base.ts";
import type { CommandResult, ExecuteOptions } from "../driver-base.ts";
import {
  AMBIT_BAD_COMMAND,
  AMBIT_COMMANDS,
  AMBIT_COMMAND_OVERRIDES,
  AMBIT_SILENT_COMMANDS,
} from "./commands.ts";
import { AMBIT_FRAMING } from "./config.ts";
import type { AmbitDriverConfig } from "./config.ts";
import { parseAmbitBootDump } from "./device-info.ts";
import type { AmbitDeviceInfo } from "./device-info.ts";
import { ambitDeviceState } from "./device-state.ts";
import type { AmbitDeviceState, AmbitSpectralCalibrationRead } from "./device-state.ts";
import type { AmbitStreamEvents } from "./interface.ts";
import { AMBIT_REPLY_PARSERS, parseSpecCalReply } from "./response-parsers.ts";
import {
  SPEC_RAW_REPLY_BYTES,
  afterReplyStart,
  decodeSpecRawReply,
  specRawCommandFrame,
} from "./spec-raw.ts";
import type { AmbitSpecRawReading } from "./spec-raw.ts";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The firmware's `BAD COMMAND`: a command this build does not know, rather than a failed read. */
export class AmbitCommandRejected extends Error {
  constructor(readonly command: string) {
    super(`Ambit rejected the command: ${command}`);
    this.name = "AmbitCommandRejected";
  }
}

/** A line that breaks can deliver a zero byte, which is no text. */
const PRINTED_TEXT = /[\x21-\x7e]/;

export class AmbitDriver extends DeviceDriver<AmbitStreamEvents> {
  override readonly family: SensorFamily = "ambit";

  private readonly defaultTimeoutMs: number;
  private readonly quietWindowMs: number;
  private readonly protocolTimeoutMs: number;

  private rxBuffer = "";
  private onChunk: (() => void) | undefined;
  /** Bytes of the binary reply being read; undefined while the console speaks text. */
  private binaryReply: Uint8Array | undefined;
  private onBinaryChunk: (() => void) | undefined;
  private lastTrafficAt = 0;
  /** eFuse MAC from the last trace, remembered for identity reporting. */
  private sensorId: string | undefined;
  /** The last boot dump read: another costs the unit a restart. */
  private bootInfo: AmbitDeviceInfo | undefined;

  constructor(config?: AmbitDriverConfig, logger?: Logger) {
    super(logger);
    this.defaultTimeoutMs = config?.timeoutMs ?? AMBIT_FRAMING.DEFAULT_TIMEOUT;
    this.quietWindowMs = config?.quietWindowMs ?? AMBIT_FRAMING.QUIET_WINDOW_MS;
    this.protocolTimeoutMs = config?.protocolTimeoutMs ?? AMBIT_FRAMING.PROTOCOL_TIMEOUT;
  }

  override async initialize(transport: ITransportAdapter): Promise<void> {
    await super.initialize(transport);
    this.rxBuffer = "";
    transport.onDataReceived((data) => this.handleDataReceived(data));
    transport.onBytesReceived?.((data) => this.handleBytesReceived(data));

    // Best-effort wake so the first real command does not race the sleep
    // loop; a failure surfaces on that first command instead of here.
    try {
      await this.wake();
    } catch {
      this.log.warn("Ambit wake handshake failed during initialize");
    }
  }

  private handleDataReceived(data: string): void {
    // The sleep loop emits non-ASCII idle/boot bytes, and a cmd 35 reply's end byte leaves
    // the decoder as U+FFFD at the head of the next chunk; strip them before they corrupt
    // a reply.
    let clean = "";
    for (const ch of data) {
      if (ch.charCodeAt(0) <= 127) clean += ch;
    }
    this.lastTrafficAt = Date.now();
    this.rxBuffer += clean;
    if (PRINTED_TEXT.test(clean)) this.replyGuard.isRestarting = false;

    if (this.rxBuffer.length > this.maxBufferSize) {
      this.log.error("Ambit receive buffer exceeded max size, discarding data");
      void this.emitter.emit("bufferOverflow", { discardedBytes: this.rxBuffer.length });
      this.rxBuffer = "";
      return;
    }
    this.onChunk?.();
  }

  private handleBytesReceived(data: Uint8Array): void {
    if (this.binaryReply === undefined) {
      return;
    }

    const joined = new Uint8Array(this.binaryReply.length + data.length);
    joined.set(this.binaryReply);
    joined.set(data, this.binaryReply.length);
    this.binaryReply = joined;
    this.onBinaryChunk?.();
  }

  /** RX hooks over this driver's buffer for the shared reply collector. */
  private readonly rxHooks: RxCollectorHooks = {
    read: () => this.rxBuffer,
    take: () => {
      const reply = this.rxBuffer;
      this.rxBuffer = "";
      return reply;
    },
    setOnChunk: (cb) => {
      this.onChunk = cb;
    },
  };

  /**
   * Send one payload and collect the unframed reply. A reply that frames itself
   * ends on `isComplete` alone: no quiet window, because the device pauses
   * mid-reply, and no partial on the deadline, because half a trace read as a
   * whole one is worse than a failure. Everything else ends on the quiet window.
   */
  private async sendAndCollect(
    payload: string,
    quietWindowMs: number,
    timeoutMs: number,
    isComplete?: (buffer: string) => boolean,
  ): Promise<string> {
    if (!this.transport) {
      throw new Error("Transport not initialized");
    }
    this.rxBuffer = "";
    this.lastTrafficAt = Date.now();
    await this.transport.send(payload);

    const framesItself = isComplete !== undefined;
    const reply = await collectReply(this.rxHooks, {
      isComplete: isComplete ?? (() => false),
      quietMs: framesItself ? undefined : quietWindowMs,
      strictTimeout: framesItself,
      timeoutMs,
    });
    void this.emitter.emit("receivedReply", reply);
    return reply;
  }

  /** Poll hello until the ready sentinel answers, the factory bench's wake loop. */
  private async wake(): Promise<void> {
    for (let attempt = 0; attempt < AMBIT_FRAMING.WAKE_RETRIES; attempt++) {
      try {
        const reply = await this.sendAndCollect(
          `${AMBIT_COMMANDS.HELLO}${AMBIT_FRAMING.LINE_ENDING}`,
          100,
          400,
        );
        if (reply.includes(AMBIT_FRAMING.READY_SENTINEL) || /\bready\b/i.test(reply)) {
          return;
        }
      } catch {
        // silent attempt; keep polling
      }
      await delay(AMBIT_FRAMING.WAKE_INTERVAL_MS);
    }
    throw new Error("Ambit did not wake (no hello reply)");
  }

  /** Re-run the wake poll when the console has idled past the sleep threshold. */
  private async ensureAwake(): Promise<void> {
    if (Date.now() - this.lastTrafficAt < AMBIT_FRAMING.SLEEP_AFTER_IDLE_MS) return;
    await this.wake();
    this.replyGuard.begin();
  }

  /** Run protocol JSON through the firmware's openJII envelope: one write, footer-framed reply. */
  private async executeProtocol<T>(
    command: object,
    options?: ExecuteOptions,
  ): Promise<CommandResult<T>> {
    return this.exchangeResult(async () => {
      try {
        await this.ensureAwake();
        if (!this.transport) {
          throw new Error("Transport not initialized");
        }

        this.rxBuffer = "";
        this.lastTrafficAt = Date.now();
        await this.transport.send(`${JSON.stringify(command)}${AMBIT_FRAMING.LINE_ENDING}`);
        const reply = await collectReply(this.rxHooks, {
          isComplete: (buffer) =>
            parseOpenJiiEnvelope(buffer) !== null || parseOpenJiiTopLevelError(buffer) !== null,
          timeoutMs: options?.timeoutMs ?? this.protocolTimeoutMs,
          strictTimeout: true,
        });
        void this.emitter.emit("receivedReply", reply);

        const envelope = parseOpenJiiEnvelope(reply);
        if (envelope) {
          this.adoptSensorId(envelope);
          void this.emitter.emit("receivedEnvelope", envelope);
          return {
            success: true,
            data: envelope as T,
            checksum: AMBIT_FRAMING.FRAME_FOOTER,
          };
        }
        const errorCode = parseOpenJiiTopLevelError(reply);
        if (errorCode) {
          throw new Error(`Ambit rejected the protocol: ${errorCode}`);
        }
        void this.emitter.emit("parseError", { line: reply, error: "incomplete envelope" });
        throw new Error("Ambit reply was not a complete measurement envelope");
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
    });
  }

  async execute<T = unknown>(
    command: string | object,
    options?: ExecuteOptions,
  ): Promise<CommandResult<T>> {
    this.ensureInitialized();

    if (typeof command !== "string") {
      return this.executeProtocol<T>(command, options);
    }

    return this.exchangeResult(async () => {
      try {
        await this.ensureAwake();

        const trimmed = command.trim();
        const token = trimmed.split(",")[0].trim();
        const payload = `${trimmed}${AMBIT_FRAMING.LINE_ENDING}`;
        this.replyGuard.isRestarting = token === AMBIT_COMMANDS.REBOOT;

        // Calibration writers reply with nothing: fire, settle, re-verify.
        if (AMBIT_SILENT_COMMANDS.includes(token)) {
          if (!this.transport) throw new Error("Transport not initialized");
          this.rxBuffer = "";
          this.lastTrafficAt = Date.now();
          await this.transport.send(payload);
          await delay(AMBIT_FRAMING.SETTLE_MS);

          // Success is silence. Anything printed in the settle is the firmware refusing
          // the value, in its own words, which beat a readback disagreement later.
          const refusal = this.rxBuffer
            .split("\n")
            .map((line) => line.trim())
            .find((line) => line.length > 0);
          if (refusal !== undefined) {
            throw new Error(`Ambit refused ${token}: ${refusal}`);
          }

          const verify = await this.sendAndCollect(
            `${AMBIT_COMMANDS.HELLO}${AMBIT_FRAMING.LINE_ENDING}`,
            this.quietWindowMs,
            this.defaultTimeoutMs,
          );
          if (!/\bready\b/i.test(verify)) {
            throw new Error(`Ambit did not acknowledge ${token} (no ready reply)`);
          }
          return { success: true, data: { acknowledged: token } as T };
        }

        const reply =
          token === AMBIT_COMMANDS.GET_SPEC_RAW
            ? await this.readSpecRaw(options?.timeoutMs ?? this.defaultTimeoutMs)
            : await this.readTextReply(token, payload, options);
        return { success: true, data: reply as T };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
    });
  }

  /** A console reply, structured where a parser knows the command, else its text. */
  private async readTextReply(
    token: string,
    payload: string,
    options?: ExecuteOptions,
  ): Promise<unknown> {
    const override = AMBIT_COMMAND_OVERRIDES[token] ?? {};
    const reply = await this.sendAndCollect(
      payload,
      override.quietWindowMs ?? this.quietWindowMs,
      options?.timeoutMs ?? override.timeoutMs ?? this.defaultTimeoutMs,
      override.isComplete,
    );
    const text = reply.trim();

    if (text.includes(AMBIT_BAD_COMMAND)) {
      throw new AmbitCommandRejected(token);
    }

    const failure = override.findFailure?.(reply);
    if (failure !== undefined) {
      throw new Error(`Ambit could not run ${token}: ${failure}`);
    }

    return AMBIT_REPLY_PARSERS[token]?.(text) ?? text;
  }

  /**
   * Binary cmd 35 on the session the text commands use, as the bench holds one port across
   * a sweep. Its bytes also arrive decoded as text, which the next command clears before it
   * sends.
   */
  private async readSpecRaw(timeoutMs: number): Promise<AmbitSpecRawReading> {
    const sendBytes = this.transport?.sendBytes?.bind(this.transport);
    if (!sendBytes) {
      throw new Error("This connection carries only text, so the Ambit's cmd 35 cannot be read");
    }

    this.binaryReply = new Uint8Array();
    this.lastTrafficAt = Date.now();
    try {
      await sendBytes(specRawCommandFrame());
      return decodeSpecRawReply(await this.collectSpecRawReply(timeoutMs));
    } finally {
      this.binaryReply = undefined;
      this.onBinaryChunk = undefined;
    }
  }

  /**
   * Ends on a whole reading, or once the device falls quiet after the start byte, so a
   * shorter answer is decoded and refused rather than waited out.
   */
  private collectSpecRawReply(timeoutMs: number): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      let quietTimer: ReturnType<typeof setTimeout> | undefined;

      const overallTimer = setTimeout(() => {
        clearTimeout(quietTimer);
        reject(new Error("The Ambit did not answer cmd 35 in time"));
      }, timeoutMs);

      const finish = (reply: Uint8Array) => {
        clearTimeout(overallTimer);
        clearTimeout(quietTimer);
        this.onBinaryChunk = undefined;
        resolve(reply);
      };

      const check = () => {
        const afterStart = afterReplyStart(this.binaryReply ?? new Uint8Array());
        if (afterStart === null) {
          return;
        }

        if (afterStart.length >= SPEC_RAW_REPLY_BYTES) {
          finish(afterStart.subarray(0, SPEC_RAW_REPLY_BYTES));
          return;
        }

        clearTimeout(quietTimer);
        quietTimer = setTimeout(() => finish(afterStart), this.quietWindowMs);
      };

      // Bytes that arrived while the frame was still being written are already held.
      this.onBinaryChunk = check;
      check();
    });
  }

  /**
   * Promote the trace's `sensor_id` to the envelope's `device_id`.
   *
   * `sensor_id` is the ESP32 eFuse MAC, formatted uppercase colon-separated by
   * the firmware (`format_sensor_id`, trace_v3.h) precisely so it is the one
   * stable hardware identity for a unit. It only ever appears nested in the
   * trace, while the platform reads `device_id` off the envelope, so lift it.
   * A firmware-supplied `device_id` is left alone, and the value is remembered
   * so `getDeviceIdentity()` can report it once a measurement has been seen.
   */
  private adoptSensorId(envelope: Record<string, unknown>): void {
    const sensorId = findSensorId(envelope);
    if (!sensorId) return;
    this.sensorId = sensorId;
    envelope.device_id ??= sensorId;
  }

  /**
   * Identity from the hello sentinel line; the printed name is hardcoded
   * upstream. Hello carries no MAC, so `deviceId` is only populated once a
   * measurement has carried the trace's `sensor_id`; firmware 1.3.0 and later
   * also answers INFO with it (`readSerialOverInfo`).
   */
  async getDeviceIdentity(): Promise<DeviceIdentity> {
    const result = await this.execute<unknown>(AMBIT_COMMANDS.HELLO);
    const text = typeof result.data === "string" ? result.data : "";
    return {
      family: this.family,
      ...(this.sensorId ? { deviceId: this.sensorId } : {}),
      raw: { helloReply: text, ...(this.sensorId ? { sensor_id: this.sensorId } : {}) },
    };
  }

  /**
   * Reboot the device and parse its configuration dump; the MAC, build and stored
   * coefficients are reported nowhere else.
   */
  async readDeviceInfo(): Promise<AmbitDeviceInfo | null> {
    // Whatever the earlier dump said, the unit may have changed it before this restart.
    this.bootInfo = undefined;

    const result = await this.execute<unknown>(AMBIT_COMMANDS.REBOOT);
    // A failed command and a truncated dump need different handling at the bench, so the transport failure is thrown.
    if (!result.success) {
      throw result.error ?? new Error("Ambit did not answer the reboot");
    }
    const dump = typeof result.data === "string" ? result.data : "";
    const info = parseAmbitBootDump(dump);
    this.bootInfo = info ?? undefined;
    return info;
  }

  /** The name the unit booted with, from the boot dump already read where there is one. */
  async currentName(): Promise<string | undefined> {
    return this.bootInfo?.name ?? this.readName();
  }

  /**
   * Restarts the unit. `set_name` stores a name the firmware only loads at boot, and `hello`
   * prints the name the unit booted with, so only a fresh boot dump shows what it now holds.
   */
  async readName(): Promise<string | undefined> {
    const info = await this.readDeviceInfo();
    return info?.name;
  }

  /** Thrown on a failed or unreadable read; a firmware without the command reports nothing. */
  async readSpectralCalibration(): Promise<AmbitSpectralCalibrationRead> {
    const result = await this.execute<unknown>(AMBIT_COMMANDS.GET_SPEC_CAL);
    if (result.error instanceof AmbitCommandRejected) {
      return { reported: false };
    }
    if (!result.success) {
      throw result.error ?? new Error("Ambit did not answer get_spec_cal");
    }

    const values = typeof result.data === "string" ? parseSpecCalReply(result.data) : null;
    if (values === null) {
      throw new Error(`Ambit's spectral calibration could not be read: ${String(result.data)}`);
    }
    return { reported: true, values };
  }

  /**
   * The stored configuration: the boot dump, restarting the unit for one unless the caller
   * already holds it, then the spectral calibration. A spectral read that fails leaves the
   * dump standing, marked incomplete.
   */
  async readDeviceState(bootDump?: string): Promise<AmbitDeviceState> {
    const info =
      bootDump === undefined ? await this.readDeviceInfo() : parseAmbitBootDump(bootDump);
    if (info === null) {
      throw new Error("Ambit printed no configuration after restarting");
    }

    let spectral: AmbitSpectralCalibrationRead | undefined;
    try {
      spectral = await this.readSpectralCalibration();
    } catch (error) {
      this.log.warn("Ambit spectral calibration could not be read", error);
    }

    return ambitDeviceState(info, spectral);
  }

  /**
   * Identity with the MAC, which `getDeviceIdentity()` only has after a measurement.
   * Reboots the device, so this is the bench path rather than the connect path.
   */
  async getDeviceIdentityFromBootDump(): Promise<DeviceIdentity> {
    const info = await this.readDeviceInfo();
    if (info?.mac) {
      this.sensorId = info.mac;
    }
    return {
      family: this.family,
      ...(info?.mac ? { deviceId: info.mac } : {}),
      raw: { ...info },
    };
  }

  override async destroy(): Promise<void> {
    this.rxBuffer = "";
    this.onChunk = undefined;
    await super.destroy();
  }
}

/**
 * First `sensor_id` string in a measurement envelope. The firmware nests it in
 * `sample[].set[]` alongside the trace schema, so walk the envelope rather than
 * hardcoding a path that a future trace revision could move.
 */
function findSensorId(value: unknown, depth = 0): string | undefined {
  if (depth > 6 || value === null || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findSensorId(entry, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.sensor_id === "string" && record.sensor_id.trim() !== "") {
    return record.sensor_id;
  }
  for (const entry of Object.values(record)) {
    const found = findSensorId(entry, depth + 1);
    if (found) return found;
  }
  return undefined;
}
