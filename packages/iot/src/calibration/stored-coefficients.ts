import type { SensorFamily } from "../core/families.ts";
import type { IDeviceDriver } from "../driver/driver-base.ts";
import { CALIBRATION_WRITERS } from "./write-back.ts";
import type { CoefficientValue } from "./write-back.ts";

/**
 * The driver serialises its commands, so a unit that stays silent holds every later command
 * for this long; it is short of the family's default because nothing waits on the answer.
 */
export const STORED_READ_TIMEOUT_MS = 1_000;

export type StoredCoefficients = Record<string, Record<string, CoefficientValue>>;

/**
 * The blocks a unit reports its stored values for without a side effect. An Ambit's gains and
 * baseline are only in its boot dump, which costs a reboot, so that family reads nothing here.
 */
const REPORTED_BLOCKS: Partial<Record<SensorFamily, readonly string[]>> = {
  minipar: ["par"],
};

/**
 * What the unit holds for each block it can report, by the same command and parser the
 * write-back reads it back with. A block whose reply does not parse is left out.
 */
export async function readStoredCoefficients(
  driver: IDeviceDriver,
  family: SensorFamily,
): Promise<StoredCoefficients> {
  const stored: StoredCoefficients = {};

  for (const block of REPORTED_BLOCKS[family] ?? []) {
    const readbacks = CALIBRATION_WRITERS[family]?.blocks[block]?.readbacks ?? [];

    for (const readback of readbacks) {
      const result = await driver.execute(readback.command, { timeoutMs: STORED_READ_TIMEOUT_MS });
      const parsed = result.success ? readback.parse(result.data) : null;
      if (parsed === null) continue;

      const coefficients: Record<string, CoefficientValue> = { ...stored[block] };
      for (const [name, value] of Object.entries(parsed)) {
        if (value !== undefined) coefficients[name] = value;
      }
      stored[block] = coefficients;
    }
  }

  return stored;
}
