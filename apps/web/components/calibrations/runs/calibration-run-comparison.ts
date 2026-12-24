import { formatList } from "@/components/calibrations/format-list";
import { formatCoefficientValue } from "@/components/iot-devices/calibration/result/format-coefficient-value";
import { personName } from "@/components/people/person-name";
import type { Translate } from "@/components/people/person-name";
import { format } from "date-fns";
import Papa from "papaparse";

import type {
  CalibrationDefinitionRun,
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

interface ComparisonChoices {
  block: string | undefined;
  showTestRuns: boolean;
}

/**
 * The runs on screen, in the chosen block, with the text of each table cell and the values of
 * each CSV cell, so the table and the export are built from the same rows and columns.
 */
export class CalibrationRunComparison {
  /** Every block any run produced, so hiding test runs never takes a block away. */
  readonly blocks: string[];

  readonly block: string | undefined;

  /** Newest first, as the server lists them. */
  readonly runs: CalibrationDefinitionRun[];

  readonly testRunCount: number;

  /** The chosen block's coefficients among the runs on screen. */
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
    allRuns: CalibrationDefinitionRun[],
    choices: ComparisonChoices,
    private readonly t: Translate,
    private readonly tCommon: Translate,
    private readonly locale: string,
  ) {
    this.testRunCount = allRuns.filter((run) => CalibrationRunComparison.isTestRun(run)).length;
    this.runs = choices.showTestRuns
      ? allRuns
      : allRuns.filter((run) => !CalibrationRunComparison.isTestRun(run));

    this.blocks = [...new Set(allRuns.flatMap((run) => Object.keys(run.blocks ?? {})))].sort();
    const isChosenBlockListed = choices.block !== undefined && this.blocks.includes(choices.block);
    this.block = isChosenBlockListed ? choices.block : this.firstBlockWithCoefficients();

    const coefficientValues = this.runs.flatMap((run) =>
      Object.entries(this.blockOf(run)?.coefficients ?? {}),
    );
    this.coefficients = [...new Set(coefficientValues.map(([name]) => name))];
    this.plottableCoefficients = this.coefficients.filter((name) =>
      coefficientValues.some(([valueName, value]) => valueName === name && !Array.isArray(value)),
    );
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

  /** One line per device, oldest point first, over the runs on screen that hold a value. */
  series(coefficient: string): RunSeries[] {
    const byDevice = new Map<string, RunSeries>();
    const oldestFirst = [...this.runs].sort((left, right) =>
      left.createdAt.localeCompare(right.createdAt),
    );

    for (const run of oldestFirst) {
      const value = this.blockOf(run)?.coefficients?.[coefficient];
      if (typeof value !== "number") {
        continue;
      }

      const line = byDevice.get(run.deviceId) ?? {
        deviceId: run.deviceId,
        name: run.deviceName,
        x: [],
        y: [],
      };
      line.x.push(new Date(run.createdAt));
      line.y.push(value);
      byDevice.set(run.deviceId, line);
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

  /** A block every run on screen skipped has nothing to plot or list, so it is not where the tab opens. */
  private firstBlockWithCoefficients(): string | undefined {
    const hasCoefficients = (block: string) =>
      this.runs.some((run) => run.blocks?.[block]?.coefficients != null);

    return this.blocks.find(hasCoefficients) ?? this.blocks.at(0);
  }

  private blockOf(run: CalibrationDefinitionRun): CalibrationRunBlockSummary | undefined {
    return this.block === undefined ? undefined : run.blocks?.[this.block];
  }
}
