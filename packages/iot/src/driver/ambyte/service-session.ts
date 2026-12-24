/**
 * One framed service session on an open console, as the contract's "Enter service and validate
 * every physical line" and "Discover, bind and identify a durable operation" lay it out, without
 * an operation journal: a fresh `svc.version` probe, entry through `svc` when the console
 * answers, version checks, then `svc.bind`. Stop-and-wait, one request outstanding.
 */
import type { AmbyteServiceAction } from "./commands.ts";
import { AMBYTE_SERVICE_EXIT, AMBYTE_SERVICE_VERSION, ambyteServiceBind } from "./commands.ts";
import { AMBYTE_FRAMING } from "./config.ts";
import { AmbyteRefusal, AmbyteTransportError, AmbyteUnknownOutcome } from "./errors.ts";
import type { AmbyteServiceVersion } from "./interface.ts";
import {
  AMBYTE_SERVICE_REASONS,
  decodeServiceFrame,
  encodeServiceFrame,
  hasExactKeys,
} from "./service-frame.ts";

/** What a session needs from the driver that owns the port. */
export interface AmbyteServiceLink {
  /** Runs one exchange in the driver's command queue. */
  serialize<T>(exchange: () => Promise<T>): Promise<T>;
  write(text: string): Promise<void>;
  /** The next LF-terminated line, LF included. */
  readLine(deadline: number): Promise<string>;
  hasPendingInput(): boolean;
  emitFrame(correlation: number, body: Record<string, unknown>): void;
}

/** The console answered instead of the service, so `svc` has to be sent. */
class PlainConsoleAnswer extends Error {}

const MAX_CORRELATION = 0xffffffff;
const DISCOVERY_SKIPPED_LINES = new Set(["\n", "\r\n", "ambyte> \r\n", "ambyte> \n"]);
const UNRECOGNIZED_LINES = new Set(["Unrecognized command\n", "Unrecognized command\r\n"]);
const FRAME_PREFIX = /^[0-9a-f]{8} /;
const STORE_CHANGED = "The unit's store changed; read the saved result before a new request";

function isServiceReason(value: unknown): value is string {
  return typeof value === "string" && AMBYTE_SERVICE_REASONS.includes(value);
}

export class AmbyteServiceSession {
  private correlation = 0;
  private active = false;
  private version: AmbyteServiceVersion | undefined;

  constructor(
    private readonly link: AmbyteServiceLink,
    private readonly timeoutMs: number,
  ) {}

  get isActive(): boolean {
    return this.active;
  }

  /** Store, actions and highest operation id from this session's `svc.version`. */
  get serviceVersion(): AmbyteServiceVersion | undefined {
    return this.version;
  }

  async open(): Promise<void> {
    this.invalidate();
    this.version = undefined;
    try {
      const version = await this.discover();
      this.version = version;
      await this.exchange(ambyteServiceBind(version.store));
      this.active = true;
    } catch (error) {
      this.invalidate();
      throw error;
    }
  }

  /**
   * One action on the bound session. A refusal carries the unit's reason; a transport error or an
   * unknown outcome ends the session.
   */
  async request<T>(action: AmbyteServiceAction<T>): Promise<T> {
    if (!this.active) {
      throw new AmbyteTransportError("A fresh service binding is required");
    }
    return this.exchange(action);
  }

  /** Back to the plain console. The session is over whether or not the unit confirmed it. */
  async exit(): Promise<void> {
    try {
      if (this.active) await this.exchange(AMBYTE_SERVICE_EXIT);
    } finally {
      this.invalidate();
    }
  }

  private invalidate(): void {
    this.active = false;
  }

  private async discover(): Promise<AmbyteServiceVersion> {
    try {
      return await this.exchange(AMBYTE_SERVICE_VERSION, { isDiscovery: true });
    } catch (error) {
      if (!(error instanceof PlainConsoleAnswer)) throw error;
    }

    const ready = await this.link.serialize(() => this.enter());
    const version = await this.exchange(AMBYTE_SERVICE_VERSION);
    if (ready !== version.store) {
      throw new AmbyteTransportError("Store changed during service entry");
    }
    return version;
  }

  /** Sends `svc` and reads to its ready frame, past whatever the console printed first. */
  private async enter(): Promise<unknown> {
    await this.link.write(`svc${AMBYTE_FRAMING.SERVICE_LINE_ENDING}`);
    const deadline = Date.now() + this.timeoutMs;
    let entryBytes = 0;

    for (;;) {
      const line = await this.link.readLine(deadline);
      entryBytes += line.length;
      if (entryBytes > AMBYTE_FRAMING.SERVICE_ENTRY_MAX_BYTES) {
        throw new AmbyteTransportError("Service entry produced too much plain output");
      }

      const decoded = decodeServiceFrame(line);
      if (decoded.kind === "plain") continue;
      if (decoded.kind === "invalid") {
        if (FRAME_PREFIX.test(line)) {
          throw new AmbyteTransportError(`Invalid service ${decoded.problem}`);
        }
        continue;
      }

      const { body } = decoded;
      const isReady =
        decoded.correlation === 0 &&
        hasExactKeys(body, ["ok", "store", "service", "state"]) &&
        body.ok === true &&
        body.service === 1 &&
        body.state === "ready";
      if (!isReady) throw new AmbyteTransportError("Invalid service ready marker");
      return body.store;
    }
  }

  private exchange<T>(
    action: AmbyteServiceAction<T>,
    options: { isDiscovery?: boolean } = {},
  ): Promise<T> {
    return this.link.serialize(async () => {
      if (this.active && this.link.hasPendingInput()) {
        this.invalidate();
        throw new AmbyteTransportError("Unsolicited service bytes invalidate the session");
      }

      this.correlation = (this.correlation % MAX_CORRELATION) + 1;
      const frame = encodeServiceFrame(this.correlation, action.body);
      if (frame === null) {
        throw new RangeError(`Not a service request line: ${action.body}`);
      }

      try {
        await this.link.write(frame);
        const response = await this.receive(action.body, frame, options.isDiscovery ?? false);
        return action.read(response);
      } catch (error) {
        const endsSession =
          error instanceof AmbyteTransportError || error instanceof AmbyteUnknownOutcome;
        if (endsSession) this.invalidate();
        throw error;
      }
    });
  }

  private async receive(
    action: string,
    probe: string,
    isDiscovery: boolean,
  ): Promise<Record<string, unknown>> {
    const deadline = Date.now() + this.timeoutMs;
    let discoveryBytes = 0;

    for (;;) {
      const line = await this.link.readLine(deadline);
      discoveryBytes += line.length;

      if (isDiscovery) {
        if (discoveryBytes > AMBYTE_FRAMING.SERVICE_ENTRY_MAX_BYTES) {
          throw new AmbyteTransportError("Too much plain service discovery output");
        }
        // An older image without the frame filter echoes the request.
        if (line === probe || line === `${probe.slice(0, -1)}\r\n`) continue;
        if (UNRECOGNIZED_LINES.has(line)) throw new AmbyteRefusal(action, "unsupported");
        if (DISCOVERY_SKIPPED_LINES.has(line)) continue;
      }

      const decoded = decodeServiceFrame(line);
      if (decoded.kind === "plain") {
        if (isDiscovery) throw new PlainConsoleAnswer();
        throw new AmbyteTransportError("The plain console answered inside the service session");
      }
      if (decoded.kind === "invalid") {
        throw new AmbyteTransportError(`Invalid service ${decoded.problem}`);
      }

      this.link.emitFrame(decoded.correlation, decoded.body);
      return this.checked(action, decoded.correlation, decoded.body, isDiscovery);
    }
  }

  private checked(
    action: string,
    correlation: number,
    body: Record<string, unknown>,
    isDiscovery: boolean,
  ): Record<string, unknown> {
    const isNotice = correlation === 0 && Boolean(body.reason);
    if (isNotice) {
      const isValidNotice =
        hasExactKeys(body, ["ok", "store", "reason"]) &&
        body.ok === false &&
        isServiceReason(body.reason);
      if (!isValidNotice) throw new AmbyteTransportError("Invalid service session notice");
      if (isDiscovery && body.reason === "mode_required") throw new PlainConsoleAnswer();
      throw new AmbyteTransportError(
        "Service session ended or rejected a frame; reconnect and read the saved result",
      );
    }

    if (correlation !== this.correlation) {
      throw new AmbyteTransportError("Service response correlation does not match");
    }

    const boundStore = this.version?.store;
    if (boundStore !== undefined && body.store !== boundStore) {
      throw new AmbyteUnknownOutcome(action, STORE_CHANGED);
    }

    if (body.ok === false) {
      const isValidError = hasExactKeys(body, ["ok", "store", "reason"]);
      if (!isValidError || !isServiceReason(body.reason)) {
        throw new AmbyteTransportError("Invalid service error reason");
      }
      if (body.reason === "not_bound") {
        throw new AmbyteTransportError("Service session is not bound; probe and bind again");
      }
      if (body.reason === "store_changed") throw new AmbyteUnknownOutcome(action, STORE_CHANGED);
      throw new AmbyteRefusal(action, body.reason);
    }

    return body;
  }
}
