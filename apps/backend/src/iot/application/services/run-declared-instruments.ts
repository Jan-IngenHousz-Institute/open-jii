import { Injectable } from "@nestjs/common";

import type { BenchInstrumentDeclarationContent } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { RigDeclarationRef } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type {
  RecordedBenchInstrument,
  RecordedBenchInstrumentList,
  RunBenchInstrument,
  RunBenchInstrumentList,
  RunDeclaredInstrument,
} from "@repo/api/domains/iot/calibration/iot-calibration.schema";

import { Result, failure, success } from "../../../common/utils/fp-utils";
import type { BenchInstrumentDeclarationRevisionDto } from "../../core/models/iot-bench-instrument-declaration.model";
import { IotBenchInstrumentDeclarationRepository } from "../../core/repositories/iot-bench-instrument-declaration.repository";

/**
 * Names the declared instruments of runs being read. A run stores only the revision whose
 * commands it sent, and a revision never changes, so the name is read rather than copied.
 */
@Injectable()
export class RunDeclaredInstruments {
  constructor(private readonly declarationRepository: IotBenchInstrumentDeclarationRepository) {}

  /** One read for all the runs, so a list costs no query per row. */
  async describe<T extends { instruments: RecordedBenchInstrumentList | null }>(
    runs: T[],
  ): Promise<Result<(Omit<T, "instruments"> & { instruments: RunBenchInstrumentList | null })[]>> {
    const refs = runs.flatMap((run) =>
      (run.instruments ?? []).flatMap((instrument) =>
        instrument.connected && instrument.declaration ? [instrument.declaration] : [],
      ),
    );
    const found = await this.declarationRepository.findRevisions(refs);
    if (found.isFailure()) {
      return failure(found.error);
    }

    const revisions = found.value;
    return success(
      runs.map(({ instruments, ...run }) => ({
        ...run,
        instruments:
          instruments?.map((instrument) => this.describeOne(instrument, revisions)) ?? null,
      })),
    );
  }

  private describeOne(
    instrument: RecordedBenchInstrument,
    revisions: BenchInstrumentDeclarationRevisionDto[],
  ): RunBenchInstrument {
    if (!instrument.connected) {
      return instrument;
    }

    const { declaration, ...recorded } = instrument;
    return declaration
      ? { ...recorded, declaration: this.describeDeclaration(declaration, revisions) }
      : recorded;
  }

  private describeDeclaration(
    ref: RigDeclarationRef,
    revisions: BenchInstrumentDeclarationRevisionDto[],
  ): RunDeclaredInstrument {
    const found = revisions.find(
      ({ declarationId, revision }) => declarationId === ref.id && revision === ref.revision,
    );
    return {
      ...ref,
      name: found?.name ?? null,
      isReference: found ? this.isReference(found) : null,
    };
  }

  /** A supply that reads back the current it was set to measures nothing a unit is held against. */
  private isReference({ setpoints, readings }: BenchInstrumentDeclarationContent): boolean {
    const setUnits = new Set(setpoints.map(({ unit }) => unit));
    return readings.some(({ unit }) => !setUnits.has(unit));
  }
}
