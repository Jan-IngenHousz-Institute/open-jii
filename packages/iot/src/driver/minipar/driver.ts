/**
 * MiniPAR driver: dual-mode ESP32 serial console.
 *
 * LINE mode: a plain string command replies with raw text ending in one CRLF;
 * the repeats of `par,N` and its siblings share that line, joined by `;`. A
 * refusal is `error:<reason>`, or JSON carrying `error` from the spectrometer
 * commands. JSON mode: a protocol array/object is sent in one write and the
 * firmware replies with a JSON envelope of `device_*` header fields plus a
 * `sample` array, terminated by the constant `7A1E3AA1` footer.
 */
import type { DeviceIdentity, SensorFamily } from "../../core/families.ts";
import type { ITransportAdapter } from "../../transport/interface.ts";
import { collectReply, parseOpenJiiEnvelope } from "../../utils/framing/openjii-envelope.ts";
import type {
  CollectReplyOptions,
  RxCollectorHooks,
} from "../../utils/framing/openjii-envelope.ts";
import type { Logger } from "../../utils/logger/logger.ts";
import { DeviceDriver } from "../driver-base.ts";
import type { CommandResult, ExecuteOptions } from "../driver-base.ts";
import { MINIPAR_COMMANDS, MINIPAR_SERIAL_PROTOCOL } from "./commands.ts";
import { MINIPAR_FRAMING } from "./config.ts";
import type { MiniParDriverConfig } from "./config.ts";
import type { MiniParStreamEvents } from "./interface.ts";

/** Diagnostic lines the firmware can print ahead of a spectrometer command's reply. */
const DIAGNOSTIC_LINE = /^\[(?:spectrometer-debug|as7343-init|as7343-debug)\]/;

const MAC_ADDRESS = /^[0-9A-F]{2}(?::[0-9A-F]{2}){5}$/i;

/** The name the firmware holds until one is set: the unit has not been named. */
const DEFAULT_NAME = /noname/i;

export class MiniParDriver extends DeviceDriver<MiniParStreamEvents> {
  override readonly family: SensorFamily = "minipar";

  private readonly defaultTimeoutMs: number;
  private readonly protocolTimeoutMs: number;
  private readonly serialTimeoutMs: number;

  private rxBuffer = "";
  private onChunk: (() => void) | undefined;

  constructor(config?: MiniParDriverConfig, logger?: Logger) {
    super(logger);
    this.defaultTimeoutMs = config?.timeoutMs ?? MINIPAR_FRAMING.DEFAULT_TIMEOUT;
    this.protocolTimeoutMs = config?.protocolTimeoutMs ?? MINIPAR_FRAMING.PROTOCOL_TIMEOUT;
    this.serialTimeoutMs = config?.serialTimeoutMs ?? MINIPAR_FRAMING.SERIAL_TIMEOUT;
  }

  override initialize(transport: ITransportAdapter): void {
    void super.initialize(transport);
    this.rxBuffer = "";
    transport.onDataReceived((data) => this.handleDataReceived(data));
  }

  private handleDataReceived(data: string): void {
    this.rxBuffer += data;
    if (this.rxBuffer.length > this.maxBufferSize) {
      this.log.error("MiniPAR receive buffer exceeded max size, discarding data");
      void this.emitter.emit("bufferOverflow", { discardedBytes: this.rxBuffer.length });
      this.rxBuffer = "";
      return;
    }
    this.onChunk?.();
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

  private collect(options: Omit<CollectReplyOptions, "quietMs">): Promise<string> {
    return collectReply(this.rxHooks, options);
  }

  /** The reply's lines, without blank lines and the firmware's diagnostic lines. */
  private replyLines(text: string): string[] {
    return text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !DIAGNOSTIC_LINE.test(line));
  }

  private isLineReplyComplete(buffer: string): boolean {
    const endedLines = buffer.slice(0, buffer.lastIndexOf("\n") + 1);
    return this.replyLines(endedLines).length > 0;
  }

  /**
   * The firmware's reason when the reply or any of its `;`-joined repeats is a
   * refusal: `error:<reason>`, or JSON carrying `error` at the top level or one
   * level down.
   */
  private refusalOf(text: string): string | undefined {
    for (const part of text.split(";").map((p) => p.trim())) {
      if (part.startsWith("error:")) return part;

      const reason = this.jsonErrorOf(part);
      if (reason !== undefined) return reason;
    }
    return undefined;
  }

  /** The reason on the first complete line of the buffer that is a refusal. */
  private refusalLineOf(buffer: string): string | undefined {
    const endedLines = buffer.slice(0, buffer.lastIndexOf("\n") + 1);
    for (const line of this.replyLines(endedLines)) {
      const refusal = this.refusalOf(line);
      if (refusal !== undefined) return refusal;
    }
    return undefined;
  }

  private jsonErrorOf(part: string): string | undefined {
    let parsed: unknown;
    try {
      parsed = JSON.parse(part);
    } catch {
      return undefined;
    }
    if (!this.isRecord(parsed)) return undefined;

    for (const candidate of [parsed, ...Object.values(parsed)]) {
      if (this.isRecord(candidate) && typeof candidate.error === "string") return candidate.error;
    }
    return undefined;
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  async execute<T = unknown>(
    command: string | object,
    options?: ExecuteOptions,
  ): Promise<CommandResult<T>> {
    this.ensureInitialized();

    return this.commandQueue.enqueue(async () => {
      try {
        if (!this.transport) {
          throw new Error("Transport not initialized");
        }
        this.rxBuffer = "";

        if (typeof command === "string") {
          await this.transport.send(`${command.trim()}${MINIPAR_FRAMING.LINE_ENDING}`);
          // Every LINE reply ends in CRLF, so a buffer without one at the timeout
          // is a reply cut short, not a whole one.
          const reply = await this.collect({
            isComplete: (buffer) => this.isLineReplyComplete(buffer),
            timeoutMs: options?.timeoutMs ?? this.defaultTimeoutMs,
            strictTimeout: true,
          });
          const text = this.replyLines(reply).join("\n");
          void this.emitter.emit("receivedLine", text);

          const refusal = this.refusalOf(text);
          if (refusal !== undefined) {
            throw new Error(`MiniPAR replied ${refusal}`);
          }
          return { success: true, data: text as T };
        }

        // JSON protocol: one write, envelope + footer reply. Firmware that cannot run it refuses
        // on a line of its own, which ends the wait.
        await this.transport.send(`${JSON.stringify(command)}${MINIPAR_FRAMING.LINE_ENDING}`);
        const reply = await this.collect({
          isComplete: (buffer) =>
            parseOpenJiiEnvelope(buffer) !== null || this.refusalLineOf(buffer) !== undefined,
          timeoutMs: options?.timeoutMs ?? this.protocolTimeoutMs,
        });
        const envelope = parseOpenJiiEnvelope(reply);
        if (!envelope) {
          const refusal = this.refusalLineOf(reply);
          if (refusal !== undefined) {
            throw new Error(`MiniPAR replied ${refusal}`);
          }

          void this.emitter.emit("parseError", { line: reply, error: "incomplete envelope" });
          throw new Error("MiniPAR reply was not a complete measurement envelope");
        }
        void this.emitter.emit("receivedEnvelope", envelope);
        return {
          success: true,
          data: envelope as T,
          checksum: MINIPAR_FRAMING.FRAME_FOOTER,
        };
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error : new Error(String(error)),
        };
      }
    });
  }

  /**
   * Identity from `hello` (`MiniPAR,<version>,<firmware>` or the JSON-mode form), with the
   * serial a JSON `hello` reports. A unit that reports none is still a MiniPAR.
   */
  async getDeviceIdentity(): Promise<DeviceIdentity> {
    const result = await this.execute<string>(MINIPAR_COMMANDS.HELLO, { timeoutMs: 3_000 });
    const text = typeof result.data === "string" ? result.data : "";

    let name: string | undefined;
    let firmwareVersion: string | undefined;
    const csv = /^minipar\s*,\s*(?<version>[^,\s]+)\s*(?:,\s*(?<firmware>[^,\s]+))?/im.exec(text);
    if (csv) {
      name = "MiniPAR";
      firmwareVersion = csv.groups?.firmware ?? csv.groups?.version;
    } else {
      try {
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (typeof parsed.name === "string" && parsed.name.trim() !== "") {
          name = parsed.name.trim();
        } else if (typeof parsed.device === "string") {
          name = parsed.device;
        }
        if (typeof parsed.version === "string") firmwareVersion = parsed.version;
      } catch {
        // unrecognized hello; identity stays minimal
      }
    }

    // Best-effort persisted name.
    const named = await this.execute<string>(MINIPAR_COMMANDS.GET_NAME, { timeoutMs: 2_000 });
    const deviceName =
      named.success && typeof named.data === "string" && named.data.trim() !== ""
        ? named.data.trim()
        : undefined;

    const serial = await this.readSerial();

    return {
      family: this.family,
      name: deviceName && !DEFAULT_NAME.test(deviceName) ? deviceName : name,
      deviceId: serial,
      firmwareVersion,
      raw: { helloReply: text, deviceName },
    };
  }

  /**
   * The eFuse MAC from the header of the envelope a JSON `hello` answers, as the firmware
   * prints it. Undefined when the unit answers no envelope, or one whose `device_id` is not a
   * MAC: firmware before mid-June 2026 printed the same placeholder on every unit.
   */
  async readSerial(): Promise<string | undefined> {
    const result = await this.execute<unknown>(MINIPAR_SERIAL_PROTOCOL, {
      timeoutMs: this.serialTimeoutMs,
    });
    if (!result.success || !this.isRecord(result.data)) return undefined;

    const deviceId = result.data.device_id;
    if (typeof deviceId !== "string") return undefined;

    const serial = deviceId.trim();
    return MAC_ADDRESS.test(serial) ? serial : undefined;
  }

  /** The name the unit holds now, as `get_name` prints it; "NoName" until one is set. */
  async readName(): Promise<string> {
    const result = await this.execute<unknown>(MINIPAR_COMMANDS.GET_NAME);
    if (!result.success) {
      throw result.error ?? new Error("MiniPAR did not answer get_name");
    }
    return typeof result.data === "string" ? result.data : "";
  }

  /** The name the unit holds now, or none while it still holds the firmware's default. */
  async currentName(): Promise<string | undefined> {
    const name = await this.readName();
    return DEFAULT_NAME.test(name) ? undefined : name;
  }

  override async destroy(): Promise<void> {
    this.rxBuffer = "";
    this.onChunk = undefined;
    await super.destroy();
  }
}
