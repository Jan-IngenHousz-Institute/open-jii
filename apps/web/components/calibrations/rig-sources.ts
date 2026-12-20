/** Offered rather than free text, because each is a name that only fails at the bench. */
import type { BenchInstrumentDeclarationRevision } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { benchInstrumentSummaries, familyCalibrationCapabilities, isSensorFamily } from "@repo/iot";

import type { AuxiliaryInstrument } from "./procedure-edits";
import { isAuxiliaryInstrument } from "./procedure-edits";

export interface ReadSource {
  role: string;
  /** Commands or reading names this role answers. */
  offered: string[];
  /** Whether `offered` is the whole set, as it is for bench equipment. */
  isExhaustive: boolean;
}

export interface SetpointOption {
  name: string;
  unit: string;
  min: number;
  max: number;
  integer: boolean;
}

export interface SetpointTarget {
  role: string;
  setpoints: SetpointOption[];
}

/** What a role's instrument sets and reads, from its built-in model or the declared revision it names. */
interface RoleChannels {
  setpoints: SetpointOption[];
  readings: string[];
}

/** The revision a role names, among those loaded; a role naming none, or one not loaded yet, has none. */
export function namedRevision(
  instrument: AuxiliaryInstrument,
  declared: readonly BenchInstrumentDeclarationRevision[],
): BenchInstrumentDeclarationRevision | undefined {
  const { declaration } = instrument;
  return declaration === undefined
    ? undefined
    : declared.find(
        (revision) =>
          revision.declarationId === declaration.id && revision.revision === declaration.revision,
      );
}

function channelsOf(
  instrument: AuxiliaryInstrument,
  declared: readonly BenchInstrumentDeclarationRevision[],
): RoleChannels | undefined {
  if (instrument.declaration !== undefined) {
    const revision = namedRevision(instrument, declared);
    return (
      revision && {
        setpoints: revision.setpoints.map((setpoint) => ({
          name: setpoint.name,
          unit: setpoint.unit,
          min: setpoint.min,
          max: setpoint.max,
          integer: setpoint.decimals === 0,
        })),
        readings: revision.readings.map((reading) => reading.name),
      }
    );
  }

  const model = benchInstrumentSummaries().find(
    (candidate) => candidate.model === instrument.model,
  );
  return (
    model && {
      setpoints: model.setpoints.map((setpoint) => ({
        name: setpoint.name,
        unit: setpoint.unit,
        min: setpoint.min,
        max: setpoint.max,
        integer: false,
      })),
      readings: model.readings.map((reading) => reading.name),
    }
  );
}

export function readSources(
  procedure: CaptureProcedure,
  family: CalibrationFamily,
  declared: readonly BenchInstrumentDeclarationRevision[],
): ReadSource[] {
  const commands = isSensorFamily(family) ? familyCalibrationCapabilities(family).commands : [];

  return (
    procedure.instruments
      .map((instrument) => {
        if (!isAuxiliaryInstrument(instrument)) {
          // A device answers whatever its firmware knows; the driver's table is the
          // documented part of that, not the whole of it.
          return { role: instrument.role, offered: commands, isExhaustive: false };
        }

        const channels = channelsOf(instrument, declared);

        return {
          role: instrument.role,
          offered: channels?.readings ?? [],
          isExhaustive: channels !== undefined,
        };
      })
      // A supply drives and answers nothing. Offering it as somewhere to read from puts a
      // role in the field that has no command behind it.
      .filter((source) => !source.isExhaustive || source.offered.length > 0)
  );
}

/** Roles with something to drive; one with nothing to set is not a target at all. */
export function setpointTargets(
  procedure: CaptureProcedure,
  family: CalibrationFamily,
  declared: readonly BenchInstrumentDeclarationRevision[],
): SetpointTarget[] {
  const deviceSetpoints = isSensorFamily(family)
    ? familyCalibrationCapabilities(family).deviceSetpoints
    : [];

  return procedure.instruments
    .map((instrument) => {
      if (!isAuxiliaryInstrument(instrument)) {
        return { role: instrument.role, setpoints: deviceSetpoints };
      }

      return {
        role: instrument.role,
        setpoints: channelsOf(instrument, declared)?.setpoints ?? [],
      };
    })
    .filter((target) => target.setpoints.length > 0);
}
