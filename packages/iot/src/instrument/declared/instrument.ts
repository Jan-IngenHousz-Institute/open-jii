/** One class for every declared instrument: the declaration supplies its commands and limits. */
import { DEFAULT_MAX_BUFFER_SIZE } from "../../driver/driver-base.ts";
import { GENERIC_SERIAL_DEFAULTS } from "../../driver/generic/config.ts";
import type { ITransportAdapter, SerialPortSettings } from "../../transport/interface.ts";
import type { Logger } from "../../utils/logger/logger.ts";
import { defaultLogger } from "../../utils/logger/logger.ts";
import { ReplyGuard } from "../../utils/reply-guard/reply-guard.ts";
import type { BenchInstrument } from "../interface.ts";
import { identityMatches } from "../interface.ts";
import {
  DECLARED_LINE_ENDINGS,
  DECLARED_MODEL_PREFIX,
  DECLARED_REPLY_QUIET_MS,
  DECLARED_VALUE_PLACEHOLDER,
  declaredIdentityPayload,
  declaredReplyLines,
} from "./declaration.ts";
import type {
  BenchInstrumentDeclaration,
  DeclaredReading,
  DeclaredSetpoint,
} from "./declaration.ts";

export interface DeclaredInstrumentConfig {
  identifyTimeoutMs?: number;
  readTimeoutMs?: number;
}

const DEFAULT_IDENTIFY_TIMEOUT_MS = 2_000;
const DEFAULT_READ_TIMEOUT_MS = 2_000;
const MAX_READING_REPLY_LENGTH = 256;

export class DeclaredBenchInstrument implements BenchInstrument {
  readonly model: string;
  readonly label: string;
  readonly identityToken: string;
  readonly setpoints: readonly DeclaredSetpoint[];
  readonly readings: readonly DeclaredReading[];

  /** The declared baud rate, with 8 data bits, one stop bit and no parity. */
  readonly serialSettings: SerialPortSettings;

  private transport: ITransportAdapter | undefined;
  private readonly log: Logger;
  private readonly identifyTimeoutMs: number;
  private readonly readTimeoutMs: number;
  private rxBuffer = "";
  private onChunk: (() => void) | undefined;
  private readonly replyGuard = new ReplyGuard();

  constructor(
    private readonly declaration: BenchInstrumentDeclaration,
    config?: DeclaredInstrumentConfig,
    logger?: Logger,
  ) {
    this.model = `${DECLARED_MODEL_PREFIX}${declaration.declarationId}`;
    this.label = declaration.name;
    this.identityToken = declaration.identityText;
    this.setpoints = declaration.setpoints;
    this.readings = declaration.readings;
    this.serialSettings = { ...GENERIC_SERIAL_DEFAULTS, baudRate: declaration.baudRate };
    this.log = logger ?? defaultLogger;
    this.identifyTimeoutMs = config?.identifyTimeoutMs ?? DEFAULT_IDENTIFY_TIMEOUT_MS;
    this.readTimeoutMs = config?.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS;
  }

  initialize(transport: ITransportAdapter): Promise<void> {
    this.transport = transport;
    this.rxBuffer = "";
    transport.onDataReceived((data) => {
      this.rxBuffer += data;
      // A miswired port can stream indefinitely; the instrument only owes one short line.
      if (this.rxBuffer.length > DEFAULT_MAX_BUFFER_SIZE) {
        this.log.error(
          `${this.declaration.name} receive buffer exceeded max size, discarding data`,
        );
        this.rxBuffer = "";
        return;
      }
      this.onChunk?.();
    });
    this.replyGuard.watch(transport);
    return Promise.resolve();
  }

  /**
   * Every line the instrument answers its identity command with, until it goes quiet after a
   * line or the identify timeout is up: an instrument may acknowledge before it names itself.
   */
  identityReply(): Promise<string[]> {
    const { identityCommand, lineEnding } = this.declaration;
    return this.replyGuard.run(() =>
      this.collectLines(
        identityCommand,
        declaredIdentityPayload(identityCommand, lineEnding),
        this.identifyTimeoutMs,
      ),
    );
  }

  /** The line of its answer that carries the identity text, or the first line when none does. */
  async identify(): Promise<string> {
    const lines = await this.identityReply();
    if (lines.length === 0) {
      throw new Error(`${this.declaration.name} did not answer`);
    }
    return lines.find((line) => identityMatches(this, line)) ?? lines[0];
  }

  async applySetpoint(name: string, value: number): Promise<void> {
    const setpoint = this.setpoints.find((candidate) => candidate.name === name);
    if (!setpoint) {
      throw new Error(`${this.declaration.name} has no setpoint "${name}"`);
    }

    // Rounding to the declared decimals can carry a value inside the limits past them:
    // 6.65 at one decimal goes out as 6.7. So the number sent is held to the limits too.
    const formatted = value.toFixed(setpoint.decimals);
    const isWithinLimits = (candidate: number) =>
      candidate >= setpoint.min && candidate <= setpoint.max;
    const isAllowed =
      Number.isFinite(value) && isWithinLimits(value) && isWithinLimits(Number(formatted));
    if (!isAllowed) {
      throw new Error(
        `Setpoint ${name} must be between ${setpoint.min} and ${setpoint.max} ${setpoint.unit}`,
      );
    }

    const transport = this.requireTransport();
    await transport.send(
      this.terminated(setpoint.command.replace(DECLARED_VALUE_PLACEHOLDER, formatted)),
    );
  }

  async read(name: string, timeoutMs?: number): Promise<number> {
    const reading = this.readings.find((candidate) => candidate.name === name);
    if (!reading) {
      throw new Error(`${this.declaration.name} has no reading "${name}"`);
    }

    const reply = await this.replyGuard.run(() =>
      this.ask(reading.command, timeoutMs ?? this.readTimeoutMs),
    );
    // The pattern runs on the page's one thread, and a long line gives a backtracking
    // pattern room to stall it before the stop path can send the safe command.
    if (reply.length > MAX_READING_REPLY_LENGTH) {
      throw new Error(
        `${this.declaration.name} answered ${reading.name} with ${reply.length} characters, more than the ${MAX_READING_REPLY_LENGTH} a reading may be`,
      );
    }

    const match = new RegExp(reading.pattern).exec(reply);
    if (!match) {
      throw new Error(
        `${this.declaration.name} answered "${reply}" to ${reading.name}, which its pattern does not match`,
      );
    }

    // An optional group that took no part in the match comes back undefined, and an empty
    // capture would read as zero.
    const [, captured = ""] = match;
    const value = Number(captured);
    const isNumber = captured.trim() !== "" && Number.isFinite(value);
    if (!isNumber) {
      throw new Error(
        `${this.declaration.name} answered "${reply}" to ${reading.name}, not a number`,
      );
    }

    return value;
  }

  /** Send the declared safe command, so an abandoned rig is not left driving anything. */
  async shutdown(): Promise<void> {
    if (!this.transport) return;
    try {
      await this.transport.send(this.terminated(this.declaration.safeCommand));
    } catch (error) {
      this.log.error(`${this.declaration.name} could not be returned to its safe state`, error);
      throw error;
    }
  }

  async destroy(): Promise<void> {
    await this.shutdown().catch(() => undefined);
    this.transport = undefined;
    this.onChunk = undefined;
    this.rxBuffer = "";
  }

  private terminated(command: string): string {
    return `${command}${DECLARED_LINE_ENDINGS[this.declaration.lineEnding]}`;
  }

  /** A board that echoes what it is sent answers with the echo first, so that line is skipped. */
  private async ask(command: string, timeoutMs: number): Promise<string> {
    const transport = this.requireTransport();
    this.rxBuffer = "";
    await transport.send(this.terminated(command));

    const deadline = Date.now() + timeoutMs;
    const first = await this.awaitLine(timeoutMs);
    // An echo with bytes missing no longer reads as one, and the answer is still to come.
    const mayBeEcho = first === command.trim() || this.replyGuard.isReplyDamaged;

    return mayBeEcho ? this.awaitLine(deadline - Date.now()) : first;
  }

  private collectLines(command: string, payload: string, timeoutMs: number): Promise<string[]> {
    const transport = this.requireTransport();
    this.rxBuffer = "";

    return new Promise<string[]>((resolve, reject) => {
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        clearTimeout(deadline);
        clearTimeout(quiet);
        this.onChunk = undefined;
      };
      const finish = () => {
        stop();
        resolve(declaredReplyLines(this.rxBuffer, command));
      };
      const deadline = setTimeout(finish, timeoutMs);

      this.onChunk = () => {
        if (declaredReplyLines(this.rxBuffer, command).length > 0) {
          clearTimeout(quiet);
          quiet = setTimeout(finish, DECLARED_REPLY_QUIET_MS);
        }
      };

      transport.send(payload).catch((error: unknown) => {
        stop();
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  private requireTransport(): ITransportAdapter {
    if (!this.transport) {
      throw new Error(`${this.declaration.name} transport not initialized`);
    }
    return this.transport;
  }

  /**
   * Resolve on the first complete line. A declared instrument may end its replies with
   * either break or both, so either ends a line, and a break ahead of the reply is not
   * an answer.
   */
  private awaitLine(timeoutMs: number): Promise<string> {
    const complete = () => {
      this.rxBuffer = this.rxBuffer.replace(/^[\r\n]+/, "");
      return /[\r\n]/.test(this.rxBuffer);
    };
    if (complete()) return Promise.resolve(this.takeLine());

    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.onChunk = undefined;
        reject(new Error(`${this.declaration.name} did not answer`));
      }, timeoutMs);

      this.onChunk = () => {
        if (!complete()) return;
        clearTimeout(timer);
        this.onChunk = undefined;
        resolve(this.takeLine());
      };
    });
  }

  private takeLine(): string {
    const end = this.rxBuffer.search(/[\r\n]/);
    const line = this.rxBuffer.slice(0, end);
    this.rxBuffer = this.rxBuffer.slice(end + 1);
    return line.trim();
  }
}
