import { formatList } from "@/components/calibrations/format-list";
import { formatCoefficientValue } from "@/components/iot-devices/calibration/result/format-coefficient-value";
import { personName } from "@/components/people/person-name";
import type { Translate } from "@/components/people/person-name";
import { format } from "date-fns";
import Papa from "papaparse";

import type {
  CalibrationDefinitionRun,
  CalibrationDefinitionRunPoint,
  CalibrationRunBlockSummary,
  RunBenchInstrument,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { benchInstrumentSummaries } from "@repo/iot";

/** What a cell shows where a run has no value. */
export const NO_VALUE = "–";

type ConnectedInstrument = Extract<RunBenchInstrument, { connected: true }>;

export interface RunSeries {
  deviceId: string;
  name: string;
  x: Date[];
  y: number[];
}

/**
 * Runs in the chosen block, with the text of each table cell and the values of each CSV cell, so
 * the table and the export share their columns. The plotted points name blocks and coefficients
 * too, so neither changes with the page of runs in hand.
 */
export class CalibrationRunComparison {
  readonly blocks: string[];

  readonly block: string | undefined;

  /** The chosen block's coefficients. */
  readonly coefficients: string[];

  /** The coefficients a line can plot: an array coefficient has no single value per run. */
  readonly plottableCoefficients: string[];

  // Names and identity lines are typed by people and units; a spreadsheet would run one that
  // starts like a formula. Only a cell that is wholly a negative number keeps its minus as is.
  private static readonly FORMULA_START = /^[=+@\t\r]|^-(?!\d*\.?\d+(?:e[+-]?\d+)?$)/i;

  // Only an instrument that reads is a reference; a lamp supply only applies setpoints.
  private static readonly REFERENCE_MODELS = new Set(
    benchInstrumentSummaries()
      .filter((summary) => summary.readings.length > 0)
      .map((summary) => summary.model),
  );

  constructor(
    /** Newest first, as the server lists them. */
    readonly runs: CalibrationDefinitionRun[],
    private readonly points: CalibrationDefinitionRunPoint[],
    chosenBlock: string | undefined,
    private readonly t: Translate,
    private readonly tCommon: Translate,
    private readonly locale: string,
  ) {
    const blockNames = [
      ...points.flatMap((point) => Object.keys(point.blocks)),
      ...runs.flatMap((run) => Object.keys(run.blocks ?? {})),
    ];
    this.blocks = [...new Set(blockNames)].sort();
    const isChosenBlockListed = chosenBlock !== undefined && this.blocks.includes(chosenBlock);
    this.block = isChosenBlockListed ? chosenBlock : this.firstBlockWithCoefficients();

    this.plottableCoefficients = CalibrationRunComparison.plottedNames(points, this.block);
    const listedCoefficients = runs.flatMap((run) =>
      Object.keys(this.blockOf(run)?.coefficients ?? {}),
    );
    this.coefficients = [...new Set([...this.plottableCoefficients, ...listedCoefficients])];
  }

  static isTestRun(run: CalibrationDefinitionRun): boolean {
    return run.definitionVersionId === null;
  }

  static references(run: CalibrationDefinitionRun): ConnectedInstrument[] {
    return (run.instruments ?? []).filter(
      (instrument): instrument is ConnectedInstrument =>
        instrument.connected && CalibrationRunComparison.isReference(instrument),
    );
  }

  /** A declared instrument whose revision is gone still counts: it may have been the reference. */
  private static isReference({ model, declaration }: ConnectedInstrument): boolean {
    return declaration === undefined
      ? CalibrationRunComparison.REFERENCE_MODELS.has(model)
      : declaration.isReference !== false;
  }

  headers(): string[] {
    const column = (name: string) => this.t(`iot.calibration.runsTab.columns.${name}`);

    return [
      column("device"),
      column("date"),
      column("version"),
      column("outcome"),
      column("operator"),
      column("reference"),
      ...this.coefficients,
      column("r2"),
      column("written"),
    ];
  }

  /**
   * A run as a spreadsheet compares it: the time in UTC, each number as stored rather than
   * rounded for the table, and an empty cell where the table shows a dash.
   */
  csvRow(run: CalibrationDefinitionRun): string[] {
    return [
      run.deviceName,
      new Date(run.createdAt).toISOString(),
      this.versionText(run),
      this.outcomeText(run),
      this.operatorText(run),
      this.referenceText(run),
      ...this.coefficients.map((name) => this.coefficientValue(run, name)),
      this.r2Value(run),
      this.writtenWord(run) ?? "",
    ];
  }

  dateText(run: CalibrationDefinitionRun): string {
    return new Date(run.createdAt).toLocaleString(this.locale);
  }

  versionText(run: CalibrationDefinitionRun): string {
    return run.definitionVersion === null
      ? this.t("iot.calibration.runs.testRun")
      : this.t("iot.calibration.runs.definition", { version: run.definitionVersion });
  }

  outcomeText(run: CalibrationDefinitionRun): string {
    return this.t(`iot.calibration.status.${run.status}`);
  }

  operatorText(run: CalibrationDefinitionRun): string {
    return personName({ displayName: run.requestedByName }, this.tCommon);
  }

  referenceText(run: CalibrationDefinitionRun): string {
    const references = CalibrationRunComparison.references(run);
    if (references.length === 0) {
      return this.t("iot.calibration.runsTab.referenceByHand");
    }

    return formatList(
      this.locale,
      references.map((instrument) =>
        this.t("iot.calibration.runsTab.referenceInstrument", {
          model: this.instrumentName(instrument),
          identity: instrument.identityLine,
        }),
      ),
    );
  }

  coefficientText(run: CalibrationDefinitionRun, name: string): string {
    const value = this.blockOf(run)?.coefficients?.[name];
    return value === undefined ? NO_VALUE : formatCoefficientValue(value);
  }

  r2Text(run: CalibrationDefinitionRun): string {
    const r2 = this.blockOf(run)?.r2 ?? null;
    return r2 === null ? NO_VALUE : r2.toFixed(4);
  }

  writtenText(run: CalibrationDefinitionRun): string {
    return this.writtenWord(run) ?? NO_VALUE;
  }

  /** One line per device, oldest point first, over the points that hold a value. */
  static series(
    points: CalibrationDefinitionRunPoint[],
    block: string | undefined,
    coefficient: string,
  ): RunSeries[] {
    const byDevice = new Map<string, RunSeries>();
    const oldestFirst = [...points].sort((left, right) =>
      left.createdAt.localeCompare(right.createdAt),
    );

    for (const point of oldestFirst) {
      const value = CalibrationRunComparison.pointValues(point, block)?.[coefficient];
      if (value === undefined) {
        continue;
      }

      const line = byDevice.get(point.deviceId) ?? {
        deviceId: point.deviceId,
        name: point.deviceName,
        x: [],
        y: [],
      };
      line.x.push(new Date(point.createdAt));
      line.y.push(value);
      byDevice.set(point.deviceId, line);
    }

    return [...byDevice.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  /** Opens with a byte order mark, without which Excel reads the file in the system's code page. */
  csv(): string {
    const rows = Papa.unparse(
      { fields: this.headers(), data: this.runs.map((run) => this.csvRow(run)) },
      { escapeFormulae: CalibrationRunComparison.FORMULA_START },
    );

    return `\uFEFF${rows}`;
  }

  /** Named after the calibration and the reader's calendar day of the export. */
  static fileName(calibrationName: string, exportedAt: Date): string {
    const slug =
      calibrationName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "untitled";

    return `${slug}-${format(exportedAt, "yyyy-MM-dd")}.csv`;
  }

  /** A declared instrument's model is an internal id, so it goes by the name its lab gave it. */
  private instrumentName({ model, declaration }: ConnectedInstrument): string {
    if (declaration === undefined) {
      return model;
    }
    return (
      declaration.name ??
      this.t("iot.calibration.run.instrumentRevision", { revision: declaration.revision })
    );
  }

  /** Only an approved run is written; it counts once every block still in force verified. */
  private writtenWord(run: CalibrationDefinitionRun): string | null {
    if (run.status !== "approved") {
      return null;
    }
    return run.writtenToDeviceAt === null
      ? this.t("iot.calibration.runsTab.notVerified")
      : this.t("iot.calibration.runsTab.verified");
  }

  private coefficientValue(run: CalibrationDefinitionRun, name: string): string {
    const value = this.blockOf(run)?.coefficients?.[name];
    if (value === undefined) {
      return "";
    }
    return Array.isArray(value) ? `[${value.join(", ")}]` : String(value);
  }

  private r2Value(run: CalibrationDefinitionRun): string {
    const r2 = this.blockOf(run)?.r2 ?? null;
    return r2 === null ? "" : String(r2);
  }

  private static pointValues(
    point: CalibrationDefinitionRunPoint,
    block: string | undefined,
  ): Record<string, number | undefined> | undefined {
    return block === undefined ? undefined : point.blocks[block];
  }

  private static plottedNames(
    points: CalibrationDefinitionRunPoint[],
    block: string | undefined,
  ): string[] {
    const names = points.flatMap((point) =>
      Object.keys(CalibrationRunComparison.pointValues(point, block) ?? {}),
    );
    return [...new Set(names)];
  }

  /** A block every run skipped has nothing to plot or list, so it is not where the tab opens. */
  private firstBlockWithCoefficients(): string | undefined {
    const isPlotted = (block: string) =>
      CalibrationRunComparison.plottedNames(this.points, block).length > 0;
    const isListed = (block: string) =>
      this.runs.some((run) => run.blocks?.[block]?.coefficients != null);

    return this.blocks.find(isPlotted) ?? this.blocks.find(isListed) ?? this.blocks.at(0);
  }

  private blockOf(run: CalibrationDefinitionRun): CalibrationRunBlockSummary | undefined {
    return this.block === undefined ? undefined : run.blocks?.[this.block];
  }
}
