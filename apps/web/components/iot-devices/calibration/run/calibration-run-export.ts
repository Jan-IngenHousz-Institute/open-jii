import { personName } from "@/components/people/person-name";
import type { Translate } from "@/components/people/person-name";
import { format } from "date-fns";

import type {
  CalibrationBlock,
  CalibrationInputSource,
  CalibrationRunDetail,
  CalibrationRunParams,
  CalibrationRunPayload,
  CalibrationRunStatus,
  CalibrationWrite,
  CalibrationWriteResults,
  DeviceCalibration,
  DeviceExchange,
  RunBenchInstrumentList,
  SkippedSeriesList,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

export const CALIBRATION_RUN_EXPORT_FORMAT = "openjii.calibration-run/1";

type Coefficients = NonNullable<CalibrationBlock["coefficients"]>;
type BlockRecord = NonNullable<CalibrationBlock["fit"]>;
type InfoRecord = NonNullable<CalibrationRunDetail["preInfo"]>;

interface ExportedPerson {
  id: string;
  name: string;
}

interface ExportedReview {
  outcome: "approved" | "rejected";
  at: string;
  by: ExportedPerson | null;
}

interface ExportedComputedBlock {
  status: "computed";
  coefficients: Coefficients | null;
  fit: BlockRecord | null;
  quality: BlockRecord | null;
}

interface ExportedRejectedBlock {
  status: "rejected";
  reason: string | null;
  fit: BlockRecord | null;
  quality: BlockRecord | null;
}

interface ExportedSkippedBlock {
  status: "skipped";
  reason: string | null;
}

interface ExportedBlocks {
  computed: Record<string, ExportedComputedBlock>;
  rejected: Record<string, ExportedRejectedBlock>;
  skipped: Record<string, ExportedSkippedBlock>;
}

interface ExportedWriteSummary {
  status: "verified" | "not completed" | "never written";
  verifiedAt: string | null;
  /** When a later approval replaced each block it took; a block it does not name is in force. */
  replacedBlocks: Record<string, string>;
  verification: CalibrationRunPayload | null;
}

interface ExportedWriteBlock {
  verified: boolean;
  error: string | null;
  exchanges: DeviceExchange[] | null;
}

interface ExportedWrite {
  id: string;
  reportedAt: string;
  reportedBy: ExportedPerson | null;
  reportedSerial: string | null;
  blocks: Record<string, ExportedWriteBlock>;
}

export interface CalibrationRunExportFile {
  format: typeof CALIBRATION_RUN_EXPORT_FORMAT;
  run: {
    id: string;
    /** Whether the run tried a draft, which has no version to name. */
    testRun: boolean;
    status: CalibrationRunStatus;
    source: CalibrationInputSource;
    startedAt: string;
    finishedAt: string | null;
    firmwareVersion: string | null;
    error: string | null;
  };
  device: { id: string; name: string | null; serialNumber: string };
  calibration: { id: string; name: string | null; version: number | null };
  ranBy: ExportedPerson;
  review: ExportedReview | null;
  settings: CalibrationRunParams | null;
  instruments: RunBenchInstrumentList | null;
  readings: CalibrationRunPayload | null;
  skippedSeries: SkippedSeriesList | null;
  blocks: ExportedBlocks | null;
  deviceState: { before: InfoRecord | null; after: InfoRecord | null };
  write: ExportedWriteSummary | null;
  writes: ExportedWrite[];
  /**
   * The path of every field above that is null, so a missing fact is never read as an empty one.
   * A test run's version is not among them: the run is known to have none.
   */
  notRecorded: string[];
  /** Fields the platform holds that the reader may not see; null in the file, never in `notRecorded`. */
  withheld: string[];
}

export interface CalibrationRunExportSource {
  run: CalibrationRunDetail;
  device: { name: string | null; serialNumber: string };
  /** Null when the reader may not read the calibration the run used. */
  calibrationName: string | null;
  /** The calibration the run's approval applied; absent for a run nobody approved. */
  applied: DeviceCalibration | undefined;
}

/** One run as a file a lab can take away: the record, its people, its blocks and every write. */
export class CalibrationRunExport {
  readonly file: CalibrationRunExportFile;

  private readonly notRecorded: string[] = [];

  private readonly withheld: string[] = [];

  constructor(
    private readonly source: CalibrationRunExportSource,
    private readonly t: Translate,
  ) {
    this.file = this.build();
  }

  fileName(): string {
    const { run, device, calibrationName } = this.source;
    // An unnamed device goes by its serial, a withheld calibration by its id.
    const parts = [device.name ?? device.serialNumber, calibrationName ?? run.definitionId].map(
      (part) => CalibrationRunExport.slug(part),
    );
    // The reader's calendar day, as the record shows when the session started.
    const startDate = format(new Date(run.createdAt), "yyyy-MM-dd");

    return `${parts.join("-")}-${startDate}.json`;
  }

  json(): string {
    return JSON.stringify(this.file, null, 2);
  }

  private build(): CalibrationRunExportFile {
    const { run, device, calibrationName, applied } = this.source;
    const isTestRun = run.definitionVersionId === null;

    return {
      format: CALIBRATION_RUN_EXPORT_FORMAT,
      run: {
        id: run.id,
        testRun: isTestRun,
        status: run.status,
        source: run.inputSource,
        startedAt: run.createdAt,
        finishedAt: this.known("run.finishedAt", run.finishedAt),
        firmwareVersion: this.known("run.firmwareVersion", run.firmwareVersion),
        error: this.known("run.error", run.errorMessage),
      },
      device: {
        id: run.deviceId,
        name: this.known("device.name", device.name),
        serialNumber: device.serialNumber,
      },
      calibration: {
        id: run.definitionId,
        name: this.unlessWithheld("calibration.name", calibrationName),
        version: isTestRun ? null : this.known("calibration.version", run.definitionVersion),
      },
      ranBy: this.person(run.requestedBy, run.requestedByName),
      review: this.review(),
      settings: this.known("settings", run.params),
      instruments: this.known("instruments", run.instruments),
      readings: this.known("readings", run.payload),
      skippedSeries: this.known("skippedSeries", run.skippedSeries),
      blocks: this.blocks(),
      deviceState: {
        before: this.known("deviceState.before", run.preInfo),
        after: this.known("deviceState.after", run.postInfo),
      },
      write: this.writeSummary(),
      writes: (applied?.writes ?? []).map((write, index) => this.writeReport(write, index)),
      notRecorded: this.notRecorded,
      withheld: this.withheld,
    };
  }

  private known<T>(path: string, value: T | null | undefined): T | null {
    if (value === null || value === undefined) {
      this.notRecorded.push(path);
      return null;
    }

    return value;
  }

  private unlessWithheld<T>(path: string, value: T | null): T | null {
    if (value === null) {
      this.withheld.push(path);
    }

    return value;
  }

  private person(id: string, name: string | null): ExportedPerson {
    return { id, name: personName({ displayName: name }, this.t) };
  }

  private review(): ExportedReview | null {
    const { run } = this.source;
    const reviewedAt = this.known("review", run.reviewedAt);
    if (reviewedAt === null) {
      return null;
    }

    const reviewer = this.known("review.by", run.reviewedBy);

    return {
      outcome: run.status === "approved" ? "approved" : "rejected",
      at: reviewedAt,
      by: reviewer === null ? null : this.person(reviewer, run.reviewedByName),
    };
  }

  private blocks(): ExportedBlocks | null {
    const blocks = this.known("blocks", this.source.run.blocks);
    if (blocks === null) {
      return null;
    }

    const exported: ExportedBlocks = { computed: {}, rejected: {}, skipped: {} };
    for (const [name, block] of Object.entries(blocks)) {
      this.addBlock(exported, name, block);
    }

    return exported;
  }

  // Grouped by status, so a rejected or skipped block is never read as one that computed.
  private addBlock(exported: ExportedBlocks, name: string, block: CalibrationBlock) {
    const path = `blocks.${block.status}.${name}`;

    switch (block.status) {
      case "computed":
        exported.computed[name] = {
          status: "computed",
          coefficients: this.known(`${path}.coefficients`, block.coefficients),
          fit: this.known(`${path}.fit`, block.fit),
          quality: this.known(`${path}.quality`, block.quality),
        };
        return;
      case "rejected":
        exported.rejected[name] = {
          status: "rejected",
          reason: this.known(`${path}.reason`, block.reason),
          fit: this.known(`${path}.fit`, block.fit),
          quality: this.known(`${path}.quality`, block.quality),
        };
        return;
      case "skipped":
        exported.skipped[name] = {
          status: "skipped",
          reason: this.known(`${path}.reason`, block.reason),
        };
        return;
    }
  }

  private writeSummary(): ExportedWriteSummary | null {
    const applied = this.known("write", this.source.applied);
    if (applied === null) {
      return null;
    }

    // Stamped once every block still in force has verified, so a replaced one may never have.
    const isVerified = applied.writtenToDeviceAt !== null;
    const hasReports = applied.writes.length > 0;

    return {
      status: isVerified ? "verified" : hasReports ? "not completed" : "never written",
      verifiedAt: this.known("write.verifiedAt", applied.writtenToDeviceAt),
      replacedBlocks: this.replacedBlocks(applied),
      verification: this.known("write.verification", applied.verification),
    };
  }

  private replacedBlocks(applied: DeviceCalibration): Record<string, string> {
    const replaced: Record<string, string> = {};
    for (const [name, replacedAt] of Object.entries(applied.blockSupersededAt)) {
      if (replacedAt !== null) {
        replaced[name] = replacedAt;
      }
    }

    return replaced;
  }

  private writeReport(write: CalibrationWrite, index: number): ExportedWrite {
    const path = `writes[${index}]`;
    const reporter = this.known(`${path}.reportedBy`, write.reportedBy);
    const results = Object.entries(write.results);

    return {
      id: write.id,
      reportedAt: write.reportedAt,
      reportedBy: reporter === null ? null : this.person(reporter, write.reportedByName),
      reportedSerial: this.known(`${path}.reportedSerial`, write.reportedSerial),
      blocks: Object.fromEntries(
        results.map(([block, result]) => [
          block,
          this.writeBlock(`${path}.blocks.${block}`, result, write.exchanges?.[block]),
        ]),
      ),
    };
  }

  private writeBlock(
    path: string,
    result: CalibrationWriteResults[string],
    exchanges: DeviceExchange[] | undefined,
  ): ExportedWriteBlock {
    return {
      verified: result.verified,
      error: this.known(`${path}.error`, result.error),
      exchanges: this.known(`${path}.exchanges`, exchanges),
    };
  }

  private static slug(name: string): string {
    const slugged = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return slugged || "untitled";
  }
}
