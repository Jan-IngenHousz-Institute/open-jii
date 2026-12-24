/**
 * Ambyte driver: the gateway's USB maintenance console v1 and framed service v1, as the firmware's
 * docs/usb-maintenance.md defines them.
 *
 * Console: one command line ending in CRLF, the echo, the handler's output, then the
 * `ambyte> ` prompt. A reply is complete when a prompt follows a line break. An image without
 * the command answers `Unrecognized command`; a handler that failed prints the ESP-IDF
 * non-zero marker. Both are refusals, told apart from a reply that never came back.
 *
 * Service: `enterService()` probes, enters with `svc`, checks `svc.version` and binds, and the
 * session it returns sends framed actions until `exit()`. The console is unusable meanwhile.
 */
import type { DeviceIdentity, SensorFamily } from "../../core/families.ts";
import type { ITransportAdapter } from "../../transport/interface.ts";
import type { Logger } from "../../utils/logger/logger.ts";
import { REPLY_DATA_LOST } from "../../utils/reply-guard/reply-guard.ts";
import { DeviceDriver } from "../driver-base.ts";
import type { CommandResult, ExecuteOptions } from "../driver-base.ts";
import { AMBYTE_IDENTITY, AMBYTE_STATUS_WIFI, ambyteRtcSet } from "./commands.ts";
import type { AmbyteConsoleCommand, AmbyteConsoleReply } from "./commands.ts";
import { AMBYTE_ESCAPE_SEQUENCE, AMBYTE_FRAMING } from "./config.ts";
import type { AmbyteDriverConfig } from "./config.ts";
import { AmbyteRefusal, AmbyteTransportError } from "./errors.ts";
import type {
  AmbyteClockReading,
  AmbyteIdentity,
  AmbyteStreamEvents,
  AmbyteWifiReading,
} from "./interface.ts";
import { decodeServiceFrame } from "./service-frame.ts";
import { AmbyteServiceSession } from "./service-session.ts";
import type { AmbyteServiceLink } from "./service-session.ts";

function stripAnsi(text: string): string {
  return text.replace(AMBYTE_ESCAPE_SEQUENCE, "");
}

/** The prompt that follows the reply, not the one the echo rides on. */
function endsWithPrompt(buffer: string): boolean {
  const plain = stripAnsi(buffer);
  const tail = plain.lastIndexOf(AMBYTE_FRAMING.PROMPT);
  return tail > 0 && plain.slice(0, tail).includes("\n");
}

export class AmbyteDriver extends DeviceDriver<AmbyteStreamEvents> {
  override readonly family: SensorFamily = "ambyte";

  private readonly defaultTimeoutMs: number;
  private readonly serviceTimeoutMs: number;
  private readonly consoleReadyTimeoutMs: number;
  private readonly nudgeIntervalMs: number;
  private readonly settleMs: number;

  private rxBuffer = "";
  private onChunk: (() => void) | undefined;
  private session: AmbyteServiceSession | undefined;

  constructor(config?: AmbyteDriverConfig, logger?: Logger) {
    super(logger);
    this.defaultTimeoutMs = config?.timeoutMs ?? AMBYTE_FRAMING.DEFAULT_TIMEOUT;
    this.serviceTimeoutMs = config?.serviceTimeoutMs ?? AMBYTE_FRAMING.SERVICE_TIMEOUT;
    this.consoleReadyTimeoutMs =
      config?.consoleReadyTimeoutMs ?? AMBYTE_FRAMING.CONSOLE_READY_TIMEOUT;
    this.nudgeIntervalMs = config?.nudgeIntervalMs ?? AMBYTE_FRAMING.NUDGE_INTERVAL_MS;
    this.settleMs = config?.settleMs ?? AMBYTE_FRAMING.SETTLE_MS;
  }

  override async initialize(transport: ITransportAdapter): Promise<void> {
    await super.initialize(transport);
    this.rxBuffer = "";
    transport.onDataReceived((data) => this.handleDataReceived(data));

    // Best effort, as the Ambit's wake: a console that is not up fails the first command instead.
    try {
      await this.waitForConsole();
    } catch {
      this.log.warn("Ambyte console did not show its prompt during initialize");
    }
  }

  private handleDataReceived(data: string): void {
    this.rxBuffer += data;

    if (this.rxBuffer.length > this.maxBufferSize) {
      this.log.error("Ambyte receive buffer exceeded max size, discarding data");
      void this.emitter.emit("bufferOverflow", { discardedBytes: this.rxBuffer.length });
      this.rxBuffer = "";
      return;
    }
    this.onChunk?.();
  }

  private get boundTransport(): ITransportAdapter {
    this.ensureInitialized();
    if (!this.transport) throw new Error("Transport not initialized");
    return this.transport;
  }

  private async write(text: string): Promise<void> {
    try {
      await this.boundTransport.send(text);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new AmbyteTransportError(`USB write failed: ${reason}`);
    }
  }

  /** Resolves true once `isDone` holds for the buffer, false when the deadline passes first. */
  private waitForBuffer(isDone: (buffer: string) => boolean, deadline: number): Promise<boolean> {
    return new Promise((resolve) => {
      const finish = (isMet: boolean) => {
        clearTimeout(timer);
        this.onChunk = undefined;
        resolve(isMet);
      };
      const timer = setTimeout(() => finish(false), Math.max(0, deadline - Date.now()));
      this.onChunk = () => {
        if (isDone(this.rxBuffer)) finish(true);
      };
      if (isDone(this.rxBuffer)) finish(true);
    });
  }

  /** Waits for a quiet line, bounded, so a late prompt or log tail is not read as a reply. */
  private async settle(): Promise<void> {
    const deadline = Date.now() + AMBYTE_FRAMING.SETTLE_MAX_MS;
    while (Date.now() < deadline) {
      const length = this.rxBuffer.length;
      await new Promise((resolve) => setTimeout(resolve, this.settleMs));
      if (this.rxBuffer.length === length) break;
    }
    this.rxBuffer = "";
  }

  /**
   * Nudge with empty lines until the prompt shows. Opening the port can reset the unit, which
   * then takes 20 to 35 s to start its console. A unit a disconnected client left in service
   * answers with frames instead, and is walked back out through a fresh probe and `svc.exit`.
   */
  async waitForConsole(timeoutMs = this.consoleReadyTimeoutMs): Promise<void> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      const answer = await this.commandQueue.enqueue(() => this.nudge(deadline));
      if (answer === "prompt") return;
      if (answer === "frame") await this.leaveStrandedService();
    }
    throw new AmbyteTransportError(
      `No Ambyte console answered within ${Math.round(timeoutMs / 1000)}s`,
    );
  }

  private async nudge(deadline: number): Promise<"prompt" | "frame" | "silent"> {
    this.rxBuffer = "";
    await this.write(AMBYTE_FRAMING.CONSOLE_LINE_ENDING);

    const nudgeDeadline = Math.min(deadline, Date.now() + this.nudgeIntervalMs);
    const isAnswered = await this.waitForBuffer(
      (buffer) => this.showsPrompt(buffer) || this.holdsFrame(buffer),
      nudgeDeadline,
    );
    const answer = !isAnswered ? "silent" : this.showsPrompt(this.rxBuffer) ? "prompt" : "frame";
    this.rxBuffer = "";
    return answer;
  }

  private async leaveStrandedService(): Promise<void> {
    const stranded = this.createSession();
    try {
      await stranded.open();
    } finally {
      await stranded.exit();
    }
  }

  private showsPrompt(buffer: string): boolean {
    return stripAnsi(buffer).includes(AMBYTE_FRAMING.PROMPT);
  }

  private holdsFrame(buffer: string): boolean {
    return buffer
      .split(/(?<=\n)/)
      .some((line) => line.endsWith("\n") && decodeServiceFrame(line).kind === "frame");
  }

  /** Send one console line and collect the reply up to the prompt that follows it. */
  private async collectConsoleReply(line: string, timeoutMs: number): Promise<AmbyteConsoleReply> {
    const request = `${line}${AMBYTE_FRAMING.CONSOLE_LINE_ENDING}`;
    if (request.length > AMBYTE_FRAMING.CONSOLE_LINE_MAX) {
      throw new RangeError(`Console request exceeds ${AMBYTE_FRAMING.CONSOLE_LINE_MAX} bytes`);
    }

    await this.settle();
    this.replyGuard.begin();
    await this.write(request);
    const isComplete = await this.waitForBuffer(endsWithPrompt, Date.now() + timeoutMs);
    const raw = this.rxBuffer;
    this.rxBuffer = "";
    if (!isComplete) {
      throw new AmbyteTransportError(
        `'${line}' got no prompt back within ${Math.round(timeoutMs / 1000)}s`,
      );
    }
    void this.emitter.emit("receivedReply", raw);

    const lines = raw.split("\n").map((physical) => physical.replace(/[\r\n]+$/, ""));
    return { lines, unitLines: lines.filter((physical) => this.isUnitLine(physical, line)) };
  }

  private isUnitLine(physical: string, request: string): boolean {
    const plain = stripAnsi(physical).trim();
    const withoutPrompt = plain.replace(/^(?:ambyte>\s*)+/, "");
    const isEcho = withoutPrompt === request;
    const isPromptOnly = withoutPrompt === "";
    const isFailureMark = plain.startsWith(AMBYTE_FRAMING.FAILURE_MARK);
    return !isEcho && !isPromptOnly && !isFailureMark;
  }

  /** `Unrecognized command` and the non-zero marker are the console's two refusals. */
  private refusalIn(name: string, reply: AmbyteConsoleReply): AmbyteRefusal | null {
    const plainLines = reply.lines.map((physical) => stripAnsi(physical).trim());
    const isUnsupported = plainLines.includes(AMBYTE_FRAMING.UNRECOGNIZED);
    const isFailed = plainLines.some((physical) =>
      physical.startsWith(AMBYTE_FRAMING.FAILURE_MARK),
    );
    const unitMessage = reply.unitLines.map(stripAnsi).join("\n");

    if (isUnsupported) return new AmbyteRefusal(name, "unsupported", unitMessage);
    if (isFailed) return new AmbyteRefusal(name, "failed", unitMessage);
    return null;
  }

  /** Run one console command; throws AmbyteRefusal or AmbyteTransportError. */
  run<T>(command: AmbyteConsoleCommand<T>): Promise<T> {
    this.ensureInitialized();

    return this.exchange(async () => {
      if (this.session?.isActive) {
        throw new Error("The Ambyte is in service mode; exit the session first");
      }

      const reply = await this.collectConsoleReply(
        command.line,
        command.timeoutMs ?? this.defaultTimeoutMs,
      );
      const refusal = this.refusalIn(command.name, reply);
      if (refusal) throw refusal;
      return command.read(reply);
    });
  }

  protected override dataLostError(): Error {
    return new AmbyteTransportError(REPLY_DATA_LOST);
  }

  /** The running identity: MAC, thing name, compiled firmware and the loaded schedule. */
  identity(): Promise<AmbyteIdentity> {
    return this.run(AMBYTE_IDENTITY);
  }

  /** `rtc set <epoch>`. A unit that refuses it throws AmbyteRefusal, never a transport error. */
  setClock(epochSeconds: number): Promise<AmbyteClockReading> {
    return this.run(ambyteRtcSet(epochSeconds));
  }

  /** Whether the unit holds an address on its Wi-Fi network, from `status`; null when it did not say. */
  wifi(): Promise<AmbyteWifiReading | null> {
    return this.run(AMBYTE_STATUS_WIFI);
  }

  /** Enter the framed service and bind it; the console is unusable until the session exits. */
  async enterService(): Promise<AmbyteServiceSession> {
    this.ensureInitialized();
    if (this.session?.isActive) {
      throw new Error("An Ambyte service session is already open");
    }

    const session = this.createSession();
    this.session = session;
    await this.commandQueue.enqueue(() => this.settle());
    await session.open();
    return session;
  }

  private createSession(): AmbyteServiceSession {
    const link: AmbyteServiceLink = {
      serialize: (exchange) => this.commandQueue.enqueue(exchange),
      write: (text) => this.write(text),
      readLine: (deadline) => this.readLine(deadline),
      hasPendingInput: () => this.rxBuffer.length > 0,
      emitFrame: (correlation, body) => {
        void this.emitter.emit("receivedFrame", { correlation, body });
      },
    };
    return new AmbyteServiceSession(link, this.serviceTimeoutMs);
  }

  private async readLine(deadline: number): Promise<string> {
    const hasLine = await this.waitForBuffer(
      (buffer) => buffer.includes("\n") || buffer.length >= AMBYTE_FRAMING.SERVICE_FRAME_MAX,
      deadline,
    );
    const end = this.rxBuffer.indexOf("\n");
    if (!hasLine || end < 0) {
      this.rxBuffer = "";
      throw new AmbyteTransportError(
        hasLine
          ? "Service response exceeds the line bound"
          : "Service response timed out; the device outcome may still be pending",
      );
    }

    const line = this.rxBuffer.slice(0, end + 1);
    this.rxBuffer = this.rxBuffer.slice(end + 1);
    return line;
  }

  // The interface lets a caller name T; this console answers text, which is what T receives.
  execute<T = unknown>(
    command: string | object,
    options?: ExecuteOptions,
  ): Promise<CommandResult<T>>;
  async execute(
    command: string | object,
    options?: ExecuteOptions,
  ): Promise<CommandResult<string>> {
    if (typeof command !== "string") {
      return {
        success: false,
        error: new Error("The Ambyte console takes text commands, not protocol JSON"),
      };
    }

    const line = command.trim();
    try {
      const text = await this.run({
        name: line.split(/\s+/)[0] ?? line,
        line,
        timeoutMs: options?.timeoutMs,
        read: (reply) => reply.unitLines.map(stripAnsi).join("\n"),
      });
      return { success: true, data: text };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }

  async getDeviceIdentity(): Promise<DeviceIdentity> {
    const identity = await this.identity();
    return {
      family: this.family,
      ...(identity.mac ? { deviceId: identity.mac } : {}),
      ...(identity.firmware ? { firmwareVersion: identity.firmware } : {}),
      storage: identity.storage,
      raw: {
        mac: identity.mac,
        thing_name: identity.thingName,
        fw: identity.firmware,
        schedule: identity.schedule,
        capabilities: identity.capabilities,
      },
    };
  }

  override async destroy(): Promise<void> {
    this.rxBuffer = "";
    this.onChunk = undefined;
    this.session = undefined;
    await super.destroy();
  }
}
