/**
 * The name a procedure writes onto the device under test, declared per family, the sibling of
 * the setpoints it applies. The limits are each firmware's own and sit beside its driver's
 * `set_name`; a family that is not listed takes no name.
 */
import type { SensorFamily } from "../core/families.ts";
import { AMBIT_NAME_MAX_LENGTH } from "../driver/ambit/commands.ts";
import { AmbitDriver } from "../driver/ambit/driver.ts";
import type { IDeviceDriver } from "../driver/driver-base.ts";
import { MINIPAR_NAME_MAX_LENGTH } from "../driver/minipar/commands.ts";
import { MiniParDriver } from "../driver/minipar/driver.ts";
import type { NameTarget } from "./interpreter.ts";

export const DEVICE_NAME_MAX_LENGTH: Partial<Record<SensorFamily, number>> = {
  ambit: AMBIT_NAME_MAX_LENGTH,
  minipar: MINIPAR_NAME_MAX_LENGTH,
};

/** The first rule a name breaks, in the order an operator would fix them. */
export type DeviceNameRule =
  | "missing"
  | "lineBreak"
  | "notPrintable"
  | "comma"
  | "edgeSpace"
  | "tooLong";

const LINE_BREAK = /[\r\n]/;
const PRINTABLE_ASCII = /^[\x20-\x7E]*$/;

/** Null when the unit can take the name whole and read it back unchanged. */
export function deviceNameIssue(name: string | null, maxLength: number): DeviceNameRule | null {
  if (name === null || name.length === 0) {
    return "missing";
  }

  // Not printable either, but it ends the console command early, so it is named apart.
  if (LINE_BREAK.test(name)) {
    return "lineBreak";
  }
  if (!PRINTABLE_ASCII.test(name)) {
    return "notPrintable";
  }

  // An Ambit stops the name at a comma and reads what follows as a second command.
  if (name.includes(",")) {
    return "comma";
  }

  // Both consoles trim what they print back, so an edge space would never read back.
  if (name.trim() !== name) {
    return "edgeSpace";
  }

  return name.length > maxLength ? "tooLong" : null;
}

/** Undefined where the family takes no name, which a run naming the device then refuses. */
export function bindDeviceName(driver: IDeviceDriver): NameTarget | undefined {
  if (driver instanceof AmbitDriver) {
    return {
      maxLength: AMBIT_NAME_MAX_LENGTH,
      currentName: () => driver.currentName(),
      readName: () => driver.readName(),
    };
  }

  if (driver instanceof MiniParDriver) {
    return {
      maxLength: MINIPAR_NAME_MAX_LENGTH,
      currentName: () => driver.currentName(),
      readName: () => driver.readName(),
    };
  }

  return undefined;
}
