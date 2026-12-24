/**
 * Executes a capture procedure against a connected rig: the only place a declared step
 * becomes serial traffic. Fitting is the sandbox's job and writing back the wizard's.
 */
import type { BenchInstrument } from "../instrument/interface.ts";
import type { Logger } from "../utils/logger/logger.ts";
import { defaultLogger } from "../utils/logger/logger.ts";
import { deviceNameIssue } from "./device-name.ts";
import {
  DeviceNameRefused,
  ProcedureAborted,
  ProcedureDeclined,
  ProcedureRigError,
  ProcedureStopped,
  UnitNameMismatch,
} from "./operator.ts";
import type { OperatorPort, ProcedureProgress, PromptNext } from "./operator.ts";
import {
  DEVICE_NAME_PLACEHOLDER,
  DUT_ROLE,
  SWEEP_STIMULUS_COLUMN,
  commandWritesDeviceName,
  isInstrumentRead,
  isInstrumentStimulus,
  stepsWriteDeviceName,
} from "./types.ts";
import type {
  CaptureProcedure,
  CaptureResult,
  InstrumentRead,
  MeasurementProtocol,
  ProcedureRead,
  ProcedureStep,
  ReadStep,
  SeriesCell,
  SeriesRow,
  SetStep,
  SetpointValue,
  SweepStep,
  UnitNameWrite,
} from "./types.ts";

/** Deliberately not generic: a reading is narrowed by toCell, so a type parameter would only invite a cast. */
export interface ReadTarget {
  execute(
    command: string | object,
    options?: { timeoutMs?: number },
  ): Promise<{ success: boolean; data?: unknown; error?: Error }>;
}

export interface SetpointTarget {
  applySetpoint(name: string, value: number): Promise<void>;
}

export interface NameTarget {
  /** The longest name the family's firmware keeps whole. */
  readonly maxLength: number;
  /** What the unit holds before a write. */
  currentName(): Promise<string | undefined>;
  /** What the unit holds after a write, read the way its firmware reports it. */
  readName(): Promise<string | undefined>;
}

/** What is plugged in, by declared role; a role may read, apply setpoints, or both. */
export interface RigBinding {
  read?: ReadTarget;
  setpoint?: SetpointTarget;
  /** Only the device under test takes a name: bench instruments are bound to roles by theirs. */
  name?: NameTarget;
}

/** The device a run is recorded against, as the platform holds it. */
export interface ProcedureDevice {
  /** Null when the device's record has no name. */
  name: string | null;
}

export interface ProcedureContext {
  /** Partial: a declared role may simply not be plugged in. */
  rig: Partial<Record<string, RigBinding>>;
  operator: OperatorPort;
  /** Needed by a command that carries `{device.name}`. */
  device?: ProcedureDevice;
  onProgress?: (event: ProcedureProgress) => void;
  logger?: Logger;
  /** Injected so tests do not wait out real settle times. */
  sleep?: (ms: number) => Promise<void>;
  /**
   * Stops the run between steps, setpoints, reads and inside a settle. Without it the
   * only way out of a sweep was to close the ports under it, and a setpoint could land
   * after the rig had been rested.
   */
  signal?: AbortSignal;
}

const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The longest text a payload cell may carry. The contract in `packages/api` holds the
 * same number and refuses a longer cell at submit, after the whole session; this package
 * cannot import it, so the two agree by value, and the refusal happens at the read.
 */
export const MAX_SERIES_CELL_TEXT = 65_536;

/**
 * Where a reading the operator took again is kept, beside the series it was taken for.
 * The contract layer owns this convention and validates payloads against it; this package
 * cannot import it, so the two must agree by spelling.
 */
export const DISCARDED_SERIES_SUFFIX = "_retaken";

export async function runCaptureProcedure(
  procedure: CaptureProcedure,
  context: ProcedureContext,
): Promise<CaptureResult> {
  const runner = new ProcedureRunner(procedure, procedure.steps, context);
  return runner.run();
}

/** The steps declared to run once the coefficients are on the device; none declared captures nothing. */
export async function runVerificationProcedure(
  procedure: CaptureProcedure,
  context: ProcedureContext,
): Promise<CaptureResult> {
  const runner = new ProcedureRunner(procedure, procedure.verify ?? [], context);
  return runner.run();
}

class ProcedureRunner {
  private readonly payload: CaptureResult["payload"] = {};
  private readonly skipped: CaptureResult["skipped"] = [];
  private readonly log: Logger;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly signal: AbortSignal | undefined;
  private unitName: UnitNameWrite | undefined;

  constructor(
    private readonly procedure: CaptureProcedure,
    private readonly steps: ProcedureStep[],
    private readonly context: ProcedureContext,
  ) {
    this.log = context.logger ?? defaultLogger;
    this.sleep = context.sleep ?? realSleep;
    this.signal = context.signal;
  }

  async run(): Promise<CaptureResult> {
    this.assertRigDeclaresDut();
    this.assertDeviceNameWritable();

    const steps = this.steps;
    for (const [index, step] of steps.entries()) {
      this.report({
        kind: "step",
        index,
        total: steps.length,
        description: describeStep(step),
      });
      try {
        this.stopIfRequested();
        await this.runStep(step, steps.slice(index + 1));
      } catch (error) {
        throw new ProcedureAborted(error instanceof Error ? error : new Error(String(error)), {
          payload: this.payload,
          skipped: this.skipped,
        });
      }
    }

    return {
      payload: this.payload,
      skipped: this.skipped,
      ...(this.unitName !== undefined ? { unitName: this.unitName } : {}),
    };
  }

  private stopIfRequested(): void {
    if (this.signal?.aborted) {
      throw new ProcedureStopped();
    }
  }

  /** A settle that a stop cuts short, rather than one the rig keeps driving through. */
  private pause(ms: number): Promise<void> {
    const signal = this.signal;
    if (!signal) {
      return this.sleep(ms);
    }
    this.stopIfRequested();

    return new Promise<void>((resolve, reject) => {
      const stop = () => reject(new ProcedureStopped());
      signal.addEventListener("abort", stop, { once: true });
      this.sleep(ms).then(() => {
        signal.removeEventListener("abort", stop);
        if (signal.aborted) {
          reject(new ProcedureStopped());
        } else {
          resolve();
        }
      }, reject);
    });
  }

  private assertRigDeclaresDut(): void {
    if (!this.procedure.instruments.some((instrument) => instrument.role === DUT_ROLE)) {
      throw new ProcedureRigError(`The procedure does not declare the "${DUT_ROLE}" instrument`);
    }
  }

  /**
   * Checked before the first step rather than at the write, so a name the unit cannot take
   * whole sends nothing at all, and the bench is never left half driven over it.
   */
  private assertDeviceNameWritable(): void {
    if (!stepsWriteDeviceName(this.steps)) {
      return;
    }

    const naming = this.context.rig[DUT_ROLE]?.name;
    if (!naming) {
      throw new ProcedureRigError(`The "${DUT_ROLE}" instrument cannot be given a name`);
    }

    const rule = deviceNameIssue(this.context.device?.name ?? null, naming.maxLength);
    if (rule !== null) {
      throw new DeviceNameRefused(rule, naming.maxLength);
    }
  }

  /** `following` is the steps after this one, so a prompt can say what answering it sets off. */
  private async runStep(step: ProcedureStep, following: ProcedureStep[]): Promise<void> {
    switch (step.kind) {
      case "operator": {
        const accepted = await this.context.operator.acknowledge(
          step.prompt,
          step.confirm,
          this.readsUntilAsked([], following),
        );
        if (!accepted) throw new ProcedureDeclined(step.prompt);
        return;
      }
      case "settle":
        await this.pause(step.ms);
        return;
      case "set":
        await this.runSetStep(step);
        return;
      case "read":
        await this.runReadStep(step, following);
        return;
      case "sweep":
        await this.runSweepStep(step, following);
        return;
    }
  }

  /** A set step produces no series, so an absent instrument always aborts. */
  private async runSetStep(step: SetStep): Promise<void> {
    const unavailable = this.missingSetpointRole(step.instrument);
    if (unavailable) {
      throw new ProcedureRigError(`Cannot set ${step.instrument} ${step.set}: ${unavailable}`);
    }
    await this.applySetpoint(step.instrument, step.set, step.value);
  }

  private async runReadStep(step: ReadStep, following: ProcedureStep[]): Promise<void> {
    const unavailable = this.missingRole(step.read);
    if (unavailable) return this.skipOrFail(step, unavailable);

    for (let attempt = 1; ; attempt++) {
      if (step.prompt) {
        const accepted = await this.context.operator.acknowledge(
          step.prompt,
          undefined,
          this.readsUntilAsked(step.read, null),
        );
        if (!accepted) {
          return this.skipOrFail(step, `operator declined: ${step.prompt}`, step.prompt);
        }
      }

      // A prompted step's row is confirmed; an unprompted one runs straight on.
      const row = await this.takeReads(step.read, undefined, step.prompt ? null : following);

      // Only a step the operator was asked to set up can be set up again.
      const isKept =
        step.prompt === undefined ||
        (await this.context.operator.confirmReading({
          series: step.series,
          stimulus: undefined,
          row,
        }));

      if (isKept) {
        this.report({ kind: "row", series: step.series, index: 0, row });
        this.commit(step.series, [row]);
        return;
      }

      this.discard(step.series, row);
      this.report({ kind: "retake", series: step.series, index: 0, attempt });
    }
  }

  private async runSweepStep(step: SweepStep, following: ProcedureStep[]): Promise<void> {
    const unavailable =
      this.missingRole(step.read) ??
      (isInstrumentStimulus(step.stimulus)
        ? this.missingSetpointRole(step.stimulus.instrument)
        : undefined);
    if (unavailable) return this.skipOrFail(step, unavailable);

    const rows: SeriesRow[] = [];
    const values = step.stimulus.values;
    // Nobody is standing over a sweep the rig drives, so only an operator-driven one can
    // be taken again.
    const isOperatorDriven = !isInstrumentStimulus(step.stimulus);

    try {
      for (const [index, value] of values.entries()) {
        this.stopIfRequested();
        this.report({
          kind: "setpoint",
          series: step.series,
          index,
          total: values.length,
          value,
        });

        for (let attempt = 1; ; attempt++) {
          const applied = await this.applyStimulus(step, index);
          if (!applied) {
            return this.skipOrFail(
              step,
              `operator declined a setpoint in ${step.series}`,
              describeStep(step),
            );
          }

          if (step.settleMs) await this.pause(step.settleMs);

          // A point the operator drove is confirmed; the rig goes on to its next point.
          const isLastPoint = index === values.length - 1;
          const afterRow = isOperatorDriven ? null : isLastPoint ? following : [step, ...following];
          const row = await this.takeReads(step.read, value, afterRow);
          row[SWEEP_STIMULUS_COLUMN] = value;

          const isKept =
            !isOperatorDriven ||
            (await this.context.operator.confirmReading({
              series: step.series,
              stimulus: value,
              row,
            }));

          if (isKept) {
            rows.push(row);
            this.report({ kind: "row", series: step.series, index, row });
            break;
          }

          this.discard(step.series, row);
          this.report({ kind: "retake", series: step.series, index, attempt });
        }
      }
    } catch (error) {
      // A fault at the ninth point of ten must not discard the eight confirmed before it;
      // the run still aborts, and the record shows how far the sweep got.
      if (rows.length > 0) {
        this.commit(step.series, rows);
      }
      throw error;
    }

    this.commit(step.series, rows);
  }

  /** Read off the narrowed stimulus so an instrument value is a number by type. */
  private async applyStimulus(step: SweepStep, index: number): Promise<boolean> {
    if (!isInstrumentStimulus(step.stimulus)) {
      const value = step.stimulus.values[index];
      return this.context.operator.acknowledge(
        interpolate(step.stimulus.operator, value),
        undefined,
        this.readsUntilAsked(step.read, null),
      );
    }

    await this.applySetpoint(
      step.stimulus.instrument,
      step.stimulus.set,
      step.stimulus.values[index],
    );
    return true;
  }

  private async applySetpoint(role: string, name: string, value: number): Promise<void> {
    const target = this.context.rig[role]?.setpoint;
    if (!target) {
      throw new ProcedureRigError(`Instrument "${role}" cannot apply setpoints`);
    }
    await target.applySetpoint(name, value);
  }

  /**
   * `value` is the sweep setpoint the reads are taken at; a read step has none. `afterRow`
   * is what runs on once the row is taken, as `readsUntilAsked` takes it.
   */
  private async takeReads(
    reads: ProcedureRead[],
    value: SetpointValue | undefined,
    afterRow: ProcedureStep[] | null,
  ): Promise<SeriesRow> {
    const row: SeriesRow = {};
    for (const [index, read] of reads.entries()) {
      row[read.as] = await this.takeOneRead(read, value, reads.slice(index + 1), afterRow);
    }
    return row;
  }

  /** `rest` is the rest of the row, so an operator is told what answering sets off. */
  private async takeOneRead(
    read: ProcedureRead,
    value: SetpointValue | undefined,
    rest: ProcedureRead[],
    afterRow: ProcedureStep[] | null,
  ): Promise<SeriesCell | null> {
    if (!isInstrumentRead(read)) {
      return this.context.operator.readValue(
        interpolate(read.operator, value),
        read.type,
        this.readsUntilAsked(rest, afterRow),
      );
    }

    const target = this.context.rig[read.instrument]?.read;
    if (!target) {
      throw new ProcedureRigError(`Instrument "${read.instrument}" cannot be read`);
    }

    const samples: SeriesCell[] = [];
    const repeat = read.repeat ?? 1;
    for (let index = 0; index < repeat; index++) {
      if (index > 0 && read.intervalMs) await this.pause(read.intervalMs);
      this.stopIfRequested();
      samples.push(await this.readOnce(target, read, value));
    }

    // One sample stays scalar; a repeat yields the series. A cell holds a numeric
    // series; anything else is kept whole as text.
    if (repeat === 1) return samples[0];
    return samples.every((sample): sample is number => typeof sample === "number")
      ? samples
      : JSON.stringify(samples);
  }

  private async readOnce(
    target: ReadTarget,
    read: InstrumentRead,
    value?: SetpointValue,
  ): Promise<SeriesCell> {
    if (read.command !== undefined && commandWritesDeviceName(read.command)) {
      return this.writeDeviceName(target, read, interpolate(read.command, value));
    }

    const command =
      read.command === undefined
        ? this.resolveProtocol(read, value)
        : interpolate(read.command, value);

    const result = await target.execute(command, { timeoutMs: read.timeoutMs });
    if (!result.success) {
      throw result.error ?? new Error(`Read "${read.as}" failed`);
    }

    const cell = toCell(result.data);
    // Refused here, at the bench, where the step can be retaken; the contract refuses the
    // same cell at submit, after the whole session, with nothing left to retry but the run.
    if (typeof cell === "string" && cell.length > MAX_SERIES_CELL_TEXT) {
      throw new Error(
        `Read "${read.as}" answered ${String(cell.length)} characters; a cell holds at most ${String(MAX_SERIES_CELL_TEXT)}`,
      );
    }
    return cell;
  }

  /**
   * Confirmed first and read back after: an Ambit answers a name write with nothing, and a
   * unit keeps a name cut short without saying so. The cell is the name the unit now holds.
   */
  private async writeDeviceName(
    target: ReadTarget,
    read: InstrumentRead,
    command: string,
  ): Promise<SeriesCell> {
    const naming = this.context.rig[read.instrument]?.name;
    const name = this.context.device?.name;
    if (!naming || !name) {
      throw new ProcedureRigError(`Instrument "${read.instrument}" cannot be given a name`);
    }

    const current = await naming.currentName();
    const isConfirmed = await this.context.operator.confirmName({ name, current });
    if (!isConfirmed) {
      throw new ProcedureDeclined(`Write the name "${name}" onto the unit`);
    }

    // The name goes in last, so text in it is never read as a placeholder.
    const result = await target.execute(command.split(DEVICE_NAME_PLACEHOLDER).join(name), {
      timeoutMs: read.timeoutMs,
    });
    if (!result.success) {
      throw result.error ?? new Error(`Writing the name "${name}" failed`);
    }

    const after = await naming.readName();
    if (after === undefined) {
      throw new ProcedureRigError("The unit reported no name after the write");
    }
    if (after !== name) {
      throw new UnitNameMismatch({ registeredName: name, unitName: after });
    }

    this.unitName = { before: current ?? null, after };
    return after;
  }

  /** A read names a protocol; the device gets the declared object, whole, or a clone per setpoint. */
  private resolveProtocol(read: InstrumentRead, value?: SetpointValue): MeasurementProtocol {
    if (read.protocol === undefined) {
      throw new ProcedureRigError(`Read "${read.as}" names neither a command nor a protocol`);
    }
    const protocol = this.procedure.protocols?.[read.protocol];
    if (!protocol) {
      throw new ProcedureRigError(
        `Read "${read.as}" names protocol "${read.protocol}", which the procedure does not declare`,
      );
    }

    if (value === undefined || !holdsPlaceholder(JSON.stringify(protocol))) {
      return protocol;
    }

    return interpolateProtocol(protocol, value);
  }

  private missingRole(reads: ProcedureRead[]): string | undefined {
    for (const read of reads) {
      if (!isInstrumentRead(read)) continue;
      if (!this.context.rig[read.instrument]?.read) {
        return `instrument "${read.instrument}" is not connected`;
      }
    }
    return undefined;
  }

  private missingSetpointRole(role: string): string | undefined {
    return this.context.rig[role]?.setpoint ? undefined : `instrument "${role}" is not connected`;
  }

  /**
   * The instrument columns read before the operator is next asked anything: the rest of
   * this row, then whatever runs on without asking. `afterRow` is null when the operator
   * confirms the row, which asks.
   */
  private readsUntilAsked(rest: ProcedureRead[], afterRow: ProcedureStep[] | null): PromptNext {
    const columns: string[] = [];
    const isAsked = collectInstrumentReads(rest, columns);

    if (!isAsked && afterRow !== null) {
      for (const step of afterRow) {
        if (!this.runsOnUnasked(step, columns)) {
          break;
        }
      }
    }

    return { reads: [...new Set(columns)] };
  }

  /**
   * Adds the columns `step` reads before it asks, and says whether the run goes on past it
   * without asking. An optional step the rig cannot serve is skipped unasked; a required
   * one ends the run.
   */
  private runsOnUnasked(step: ProcedureStep, columns: string[]): boolean {
    switch (step.kind) {
      case "settle":
        return true;
      case "set":
        return this.missingSetpointRole(step.instrument) === undefined;
      case "operator":
        return false;
      case "read":
      case "sweep": {
        const unavailable =
          this.missingRole(step.read) ??
          (step.kind === "sweep" && isInstrumentStimulus(step.stimulus)
            ? this.missingSetpointRole(step.stimulus.instrument)
            : undefined);
        if (unavailable !== undefined) {
          return step.optional === true;
        }

        const asksFirst =
          step.kind === "read" ? step.prompt !== undefined : !isInstrumentStimulus(step.stimulus);
        if (asksFirst) {
          return false;
        }
        // Every point of a sweep the rig drives reads the same columns.
        return !collectInstrumentReads(step.read, columns);
      }
    }
  }

  /**
   * An absent instrument skips an optional step and aborts a required one. A decline is
   * the operator's, not the rig's, and is raised as one so the wizard can say so.
   */
  private skipOrFail(step: ReadStep | SweepStep, reason: string, declinedPrompt?: string): void {
    if (!step.optional) {
      throw declinedPrompt === undefined
        ? new ProcedureRigError(`Step "${step.series}" cannot run: ${reason}`)
        : new ProcedureDeclined(declinedPrompt);
    }
    this.log.warn(`Skipping optional calibration step "${step.series}": ${reason}`);
    this.skipped.push({ series: step.series, reason });
    this.report({ kind: "skipped", series: step.series, reason });
  }

  private commit(series: string, rows: SeriesRow[]): void {
    this.payload[series] = rows;
    this.report({ kind: "series", series, rows: rows.length });
  }

  /**
   * A reading the operator took again is kept beside the series rather than dropped. The
   * fit never sees it, and a reviewer can still see that a point was taken twice and what
   * the first attempt said.
   */
  private discard(series: string, row: SeriesRow): void {
    const name = `${series}${DISCARDED_SERIES_SUFFIX}`;
    this.payload[name] = [...(this.payload[name] ?? []), row];
  }

  private report(event: ProcedureProgress): void {
    this.context.onProgress?.(event);
  }
}

/**
 * Adds the instrument columns read ahead of the first read that asks the operator, and says
 * whether one was reached. A name write asks before it sends.
 */
function collectInstrumentReads(reads: ProcedureRead[], columns: string[]): boolean {
  for (const read of reads) {
    if (!isInstrumentRead(read) || commandWritesDeviceName(read.command)) {
      return true;
    }
    columns.push(read.as);
  }
  return false;
}

/** The sweep setpoint, as it may be written into a prompt, a read command, or a protocol's strings. */
const SETPOINT_PLACEHOLDER = /\{value(?:\.([a-zA-Z0-9_]+))?\}/g;
const LONE_SETPOINT_PLACEHOLDER = new RegExp(`^${SETPOINT_PLACEHOLDER.source}$`);

/** Outside a sweep there is no setpoint, and the declared text stands as written. */
function interpolate(text: string, value: SetpointValue | undefined): string {
  if (value === undefined) {
    return text;
  }

  return text.replace(SETPOINT_PLACEHOLDER, (_match, key: string | undefined) => {
    if (key === undefined) {
      return typeof value === "object" ? JSON.stringify(value) : String(value);
    }
    return typeof value === "object" ? String(value[key] ?? "") : String(value);
  });
}

// search, not test: the shared pattern is global, and test would leave its lastIndex behind.
function holdsPlaceholder(text: string): boolean {
  return text.search(SETPOINT_PLACEHOLDER) !== -1;
}

/** Resolved into a clone per setpoint: the declared protocols are the definition and are never written to. */
function interpolateProtocol(
  protocol: MeasurementProtocol,
  value: SetpointValue,
): MeasurementProtocol {
  return Array.isArray(protocol)
    ? protocol.map((entry) => interpolateProtocolObject(entry, value))
    : interpolateProtocolObject(protocol, value);
}

function interpolateProtocolObject(
  protocol: Record<string, unknown>,
  value: SetpointValue,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};

  for (const [key, node] of Object.entries(protocol)) {
    resolved[key] = interpolateNode(node, value);
  }

  return resolved;
}

function interpolateNode(node: unknown, value: SetpointValue): unknown {
  if (typeof node === "string") {
    const text = interpolate(node, value);
    // A leaf that is nothing but the placeholder takes the setpoint's own type, so a
    // device gets `"pulses": [20]` rather than `["20"]`.
    const isLoneNumber = LONE_SETPOINT_PLACEHOLDER.test(node) && NUMERIC_TEXT.test(text);
    return isLoneNumber ? Number(text) : text;
  }

  if (isProtocolArray(node)) {
    return node.map((entry) => interpolateNode(entry, value));
  }

  if (isProtocolObject(node)) {
    return interpolateProtocolObject(node, value);
  }

  return node;
}

function isProtocolArray(node: unknown): node is unknown[] {
  return Array.isArray(node);
}

function isProtocolObject(node: unknown): node is Record<string, unknown> {
  return typeof node === "object" && node !== null && !Array.isArray(node);
}

const NUMERIC_TEXT = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** Narrow a driver reply to something a payload cell can hold. */
function toCell(data: unknown): SeriesCell {
  // A console prints readings as text; a reading is a number to the script and the fit.
  if (typeof data === "string" && NUMERIC_TEXT.test(data.trim())) {
    return Number(data.trim());
  }
  if (typeof data === "number" || typeof data === "string" || typeof data === "boolean") {
    return data;
  }
  if (Array.isArray(data) && data.every((entry) => typeof entry === "number")) {
    return data;
  }
  // A structured reply is kept whole: the script picks the field it needs.
  return JSON.stringify(data);
}

function describeStep(step: ProcedureStep): string {
  switch (step.kind) {
    case "operator":
      return step.prompt;
    case "settle":
      return `Settle ${step.ms} ms`;
    case "set":
      return `Set ${step.instrument} ${step.set} to ${step.value}`;
    case "read":
      return `Read ${step.series}`;
    case "sweep":
      return `Sweep ${step.series}`;
  }
}

/** A supply applies setpoints, a reference reports readings; a read's `command` is the reading's name. */
export function bindBenchInstrument(instrument: BenchInstrument): RigBinding {
  const binding: RigBinding = {};

  if (instrument.setpoints.length > 0) {
    binding.setpoint = instrument;
  }

  const read = instrument.read?.bind(instrument);
  if (read) {
    binding.read = {
      // The options carry the read's declared timeout. Dropping them let a bench
      // instrument answer on its own default while the procedure asked for longer.
      execute: async (command, options) => {
        if (typeof command !== "string") {
          return {
            success: false,
            error: new Error(`${instrument.model} takes a reading name, not a protocol`),
          };
        }
        try {
          return { success: true, data: await read(command, options?.timeoutMs) };
        } catch (error) {
          return {
            success: false,
            error: error instanceof Error ? error : new Error(String(error)),
          };
        }
      },
    };
  }

  return binding;
}

/**
 * Return every bench instrument in a rig to a safe state. Every instrument is attempted
 * whatever the others did, and a failure is then raised rather than dropped: a supply
 * that could not be zeroed is the one thing a bench operator must be told.
 */
export async function shutdownRig(instruments: Iterable<BenchInstrument>): Promise<void> {
  const failures: string[] = [];
  for (const instrument of instruments) {
    try {
      await instrument.shutdown();
    } catch (error) {
      failures.push(
        `${instrument.label ?? instrument.model}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (failures.length > 0) {
    throw new Error(`The rig is not at rest. ${failures.join("; ")}`);
  }
}
