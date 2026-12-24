/** Matches a procedure's declared rig to what is plugged in, by identity reply. */
import type { IReopenableTransportAdapter, ITransportAdapter } from "../transport/interface.ts";
import type { Logger } from "../utils/logger/logger.ts";
import { ReplyGuard } from "../utils/reply-guard/reply-guard.ts";
import { CalitoolSpectralBoard } from "./calitool/instrument.ts";
import {
  DECLARED_REPLY_QUIET_MS,
  declaredIdentityPayload,
  declaredReplyLines,
} from "./declared/declaration.ts";
import type { BenchInstrumentDeclaration, DeclaredLineEnding } from "./declared/declaration.ts";
import { DeclaredBenchInstrument } from "./declared/instrument.ts";
import type { BenchInstrument } from "./interface.ts";
import { handshakeMatches, identityMatches } from "./interface.ts";
import { KiprimDcSource } from "./kiprim/instrument.ts";
import { MicroPythonParReference } from "./micropython-par/instrument.ts";
import { MiniParReference } from "./minipar-reference/instrument.ts";

export type BenchInstrumentFactory = (logger?: Logger) => BenchInstrument;

/**
 * What one candidate may spend naming itself. A port is asked by every candidate in
 * turn, so a working instrument's own timeout would make discovery cost the sum of
 * them; a board on the other end of a cable answers in well under this.
 */
export const BENCH_PROBE_TIMEOUT_MS = 1_000;

/**
 * Probe order matters, and the MicroPython prompt stays last: its Ctrl-A would drop any
 * other instrument into whatever it makes of a control byte, and on a board that does
 * not answer it the recovery byte is never sent. Every probe ahead of it is plain text
 * that an instrument which does not know it answers with an error line.
 */
export const BENCH_INSTRUMENTS: readonly BenchInstrumentFactory[] = [
  (logger) => new KiprimDcSource({ identifyTimeoutMs: BENCH_PROBE_TIMEOUT_MS }, logger),
  (logger) => new CalitoolSpectralBoard({ identifyTimeoutMs: BENCH_PROBE_TIMEOUT_MS }, logger),
  (logger) => new MiniParReference({ identifyTimeoutMs: BENCH_PROBE_TIMEOUT_MS }, logger),
  (logger) => new MicroPythonParReference({ identifyTimeoutMs: BENCH_PROBE_TIMEOUT_MS }, logger),
];

export interface BenchIdentification {
  kind: "identified";
  instrument: BenchInstrument;

  /** What the port answered, so a caller can match a declared role's handshake against it. */
  reply: string;

  /** The unit's serial, where its instrument reports one and the unit said. */
  serial?: string;
}

export interface BenchUnrecognised {
  kind: "unrecognised";

  /**
   * What the port answered the candidates' probes, so an operator can see what is
   * plugged in instead. Empty when the port stayed silent.
   */
  replies: string[];
}

/**
 * Ask each known instrument in turn, stopping at the first that recognises its reply.
 *
 * Every candidate writes to the same port, so an identity probe has to end its line in
 * a way any of these consoles will accept. One that left a partial command behind would
 * have the next candidate's probe read fused onto it.
 */
export async function identifyBenchInstrument(
  transport: ITransportAdapter,
  logger?: Logger,
): Promise<BenchIdentification | BenchUnrecognised> {
  const replies: string[] = [];

  for (const create of BENCH_INSTRUMENTS) {
    const instrument = create(logger);
    const probe = new ProbeRecorder(transport);
    try {
      await instrument.initialize(probe);
      const reply = await instrument.identify();
      if (identityMatches(instrument, reply)) {
        probe.stop();
        const serial = await instrument.readSerial?.();
        return { kind: "identified", instrument, reply, serial };
      }
    } catch {
      // A silent or malformed answer just means "not this one".
    }

    // What the port said rather than what the candidate made of it: a candidate may read one
    // line of several, or fail at its second command after the port answered its first.
    for (const line of probe.stop()) {
      if (!replies.includes(line)) {
        replies.push(line);
      }
    }
    // Dropped, not destroyed: destroy() writes to the port, which no mismatched candidate may.
  }
  return { kind: "unrecognised", replies };
}

/** Enough for any identity banner, and a cap on a port that streams while it is probed. */
const MAX_PROBE_TRANSCRIPT = 2_000;

/**
 * Hands a candidate the port and keeps what the port sends while it probes, so a probe
 * that fails at its second command still shows the answer to its first. An identified
 * instrument goes on using this transport, so recording ends with the probe.
 */
class ProbeRecorder implements ITransportAdapter {
  private heard = "";
  private isRecording = true;

  constructor(private readonly transport: ITransportAdapter) {}

  isConnected(): boolean {
    return this.transport.isConnected();
  }

  send(data: string): Promise<void> {
    return this.transport.send(data);
  }

  onDataReceived(callback: (data: string) => void): void {
    this.transport.onDataReceived((data) => {
      if (this.isRecording) {
        this.heard = (this.heard + data).slice(0, MAX_PROBE_TRANSCRIPT);
      }
      callback(data);
    });
  }

  onDataLost(callback: () => void): void {
    this.transport.onDataLost?.(callback);
  }

  onLost(callback: (reason: Error) => void): void {
    this.transport.onLost?.(callback);
  }

  onStatusChanged(callback: (connected: boolean, error?: Error) => void): void {
    this.transport.onStatusChanged(callback);
  }

  disconnect(): Promise<void> {
    return this.transport.disconnect();
  }

  /** Ends recording and returns the lines heard, trimmed, without blank ones. */
  stop(): string[] {
    this.isRecording = false;
    return this.heard
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "");
  }
}

/**
 * Resolve a declared handshake without touching hardware. It answers for a handshake
 * that names a model. A bench that tells two units of one model apart by the name each
 * was given answers only at the port, so a handshake naming a unit resolves to null.
 */
export function benchInstrumentForHandshake(handshake: string): BenchInstrument | null {
  for (const create of BENCH_INSTRUMENTS) {
    const instrument = create();
    if (identityMatches(instrument, handshake)) {
      return instrument;
    }
  }
  return null;
}

/**
 * The declarations a role may be bound to, chosen without touching hardware: those whose identity
 * text carries the role's handshake, so a reply that carries the identity text carries it too.
 * The most specific is asked first: one declared by its serial would otherwise answer as a later
 * declaration of its whole model.
 */
export function declarationsForHandshake<T extends BenchInstrumentDeclaration>(
  declarations: readonly T[],
  handshake: string,
): T[] {
  return declarations
    .filter((declaration) => handshakeMatches(declaration.identityText, handshake))
    .sort((a, b) => b.identityText.length - a.identityText.length);
}

/**
 * The part of an identity line worth storing. An IEEE 488.2 answer is make, model, serial,
 * firmware, and the last two belong to one unit at one time, so it keeps make and model, or as
 * many fields as the handshake needs. The comma that closes the model stays, or a DP832 would
 * also match a DP832A. A line of any other shape is kept whole.
 */
export function suggestedIdentityText(line: string, handshake: string): string {
  const fields = line.split(",");
  for (let kept = 2; kept < fields.length; kept++) {
    const text = `${fields.slice(0, kept).join(",")},`;
    if (handshakeMatches(text, handshake)) {
      return text;
    }
  }
  return line;
}

export interface DeclaredIdentification<T extends BenchInstrumentDeclaration> {
  kind: "identified";
  instrument: DeclaredBenchInstrument;
  declaration: T;
  reply: string;

  /** The port as reopened at the identified declaration's settings. */
  transport: IReopenableTransportAdapter;
}

export interface DeclaredUnrecognised {
  kind: "unrecognised";

  /** The port as last reopened, for the caller to release. */
  transport: IReopenableTransportAdapter;

  /** What the port answered the candidates' identity commands. Empty when it stayed silent. */
  replies: string[];
}

/**
 * Ask each candidate in turn on the port reopened at its own settings, stopping at the first
 * that answers with a line carrying its identity text, which is the reply recorded. Kept out of
 * identifyBenchInstrument, so a declared
 * command reaches only the port of a role the declaration was chosen for.
 */
export async function identifyDeclaredInstrument<T extends BenchInstrumentDeclaration>(
  transport: IReopenableTransportAdapter,
  candidates: readonly T[],
  logger?: Logger,
): Promise<DeclaredIdentification<T> | DeclaredUnrecognised> {
  const replies: string[] = [];
  let port = transport;

  for (const declaration of candidates) {
    const instrument = new DeclaredBenchInstrument(declaration, undefined, logger);
    port = await port.reopen(instrument.serialSettings);
    await instrument.initialize(port);
    // A port that cannot be written to just means "not this one".
    const lines = await instrument.identityReply().catch(() => []);
    const reply = lines.find((line) => identityMatches(instrument, line));
    if (reply !== undefined) {
      return { kind: "identified", instrument, declaration, reply, transport: port };
    }

    for (const line of lines) {
      if (!replies.includes(line)) {
        replies.push(line);
      }
    }
    // Dropped, not destroyed: destroy() sends the safe command of an instrument that is not there.
  }

  return { kind: "unrecognised", transport: port, replies };
}

/** Long enough for an instrument reset by the port opening to come back and answer. */
const ASK_PORT_TIMEOUT_MS = 2_000;

/**
 * Send one identity command on a line of its own and keep every line the port answers, trimmed
 * and without an echo of the command, until the port has gone quiet after a line or the time
 * is up. Rejects when the line lost part of the answer.
 */
export function askPort(
  transport: ITransportAdapter,
  command: string,
  lineEnding: DeclaredLineEnding,
): Promise<string[]> {
  let heard = "";
  const linesHeard = () => declaredReplyLines(heard, command);
  const replyGuard = new ReplyGuard();
  replyGuard.watch(transport);

  const answer = () =>
    new Promise<string[]>((resolve, reject) => {
      let quiet: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        clearTimeout(deadline);
        clearTimeout(quiet);
        resolve(linesHeard());
      };
      const deadline = setTimeout(finish, ASK_PORT_TIMEOUT_MS);

      transport.onDataReceived((data) => {
        heard = (heard + data).slice(0, MAX_PROBE_TRANSCRIPT);
        if (linesHeard().length > 0) {
          clearTimeout(quiet);
          quiet = setTimeout(finish, DECLARED_REPLY_QUIET_MS);
        }
      });

      transport.send(declaredIdentityPayload(command, lineEnding)).catch((error: unknown) => {
        clearTimeout(deadline);
        clearTimeout(quiet);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });

  return replyGuard.run(answer);
}
