/**
 * Setpoints a procedure applies to the device under test itself, declared per family.
 * Bench equipment carries its own on BenchInstrument; a family driver has nowhere to put
 * them, so the registry is here and the binding is the sibling of bindBenchInstrument.
 */
import type { SensorFamily } from "../core/families.ts";
import { AMBIT_COMMANDS } from "../driver/ambit/commands.ts";
import type { IDeviceDriver } from "../driver/driver-base.ts";
import { MULTISPEQ_COMMANDS } from "../driver/multispeq/commands.ts";
import type { SetpointTarget } from "./interpreter.ts";

export interface DeviceSetpoint {
  readonly name: string;
  readonly unit: string;
  readonly min: number;
  readonly max: number;
  /** A DAC level or an LED step has no fractions. */
  readonly integer?: boolean;
  /** The level that is safe to walk away from, written back when the rig is rested. */
  readonly rest: number;
  /** False where the console answers nothing, so the driver must not wait for a reply. */
  readonly expectReply?: boolean;
  command(value: number): string;
}

/** Not confirmed against the firmware: the factory bench sweeps to 250. */
const AMBIT_LED_MAX_STEP = 255;

// The level latches until something writes another one, so resting is what turns the LED off.
const AMBIT_LED_SETTING: DeviceSetpoint = {
  name: "led_setting",
  unit: "step",
  min: 0,
  max: AMBIT_LED_MAX_STEP,
  integer: true,
  rest: 0,
  command: (value) => `${AMBIT_COMMANDS.ARRUN1},1,1,2,0,0,1,0,1,${value},1,\n,`,
};

/** The LEDs the bench drives; the board may carry more. */
const MULTISPEQ_LED_COUNT = 6;

/** The board's 12-bit DAC width, unconfirmed. */
const MULTISPEQ_LED_MAX_DAC = 4095;

const MULTISPEQ_LED_SETPOINTS: readonly DeviceSetpoint[] = Array.from(
  { length: MULTISPEQ_LED_COUNT },
  (_unused, offset): DeviceSetpoint => {
    const index = offset + 1;

    return {
      name: `led_${index}`,
      unit: "dac",
      min: 0,
      max: MULTISPEQ_LED_MAX_DAC,
      integer: true,
      rest: 0,
      // The bench writes this one silently and reads nothing back. It repeats the write,
      // having reopened the port for it; a session holds the port open, so one is enough.
      expectReply: false,
      command: (value) => `${MULTISPEQ_COMMANDS.LED_DAC}+${index}+${value}+`,
    };
  },
);

export const DEVICE_SETPOINTS: Partial<Record<SensorFamily, readonly DeviceSetpoint[]>> = {
  ambit: [AMBIT_LED_SETTING],
  multispeq: MULTISPEQ_LED_SETPOINTS,
};

/** Families on their own battery: what they drove stays on when their cable is pulled. */
const SELF_POWERED_FAMILIES: ReadonlySet<SensorFamily> = new Set(["multispeq"]);

export interface DeviceSetpointTarget extends SetpointTarget {
  /** The setpoints that were driven and have not been written back to their safe level since. */
  readonly driven: readonly string[];
  /** Whether what it drove may stay on without the cable it was driven over. */
  readonly isSelfPowered: boolean;
  /**
   * Write every setpoint this session drove back to its safe level. A device left
   * latched at the last sweep point is the hazard a bench must never be left in.
   * Propagates the console's failure, as a bench instrument's shutdown does.
   */
  rest(): Promise<void>;
}

/**
 * Undefined where the family declares nothing to set: such a device can only be read.
 * `leftDriven` names the setpoints an earlier session left driven, which rest() writes back too.
 */
export function bindDeviceSetpoints(
  driver: IDeviceDriver,
  leftDriven: readonly string[] = [],
): DeviceSetpointTarget | undefined {
  const family = driver.family;
  if (!family) {
    return undefined;
  }

  const setpoints = DEVICE_SETPOINTS[family];
  if (!setpoints?.length) {
    return undefined;
  }

  const driven = new Set(setpoints.filter(({ name }) => leftDriven.includes(name)));

  const write = async (setpoint: DeviceSetpoint, value: number) => {
    const level = setpoint.integer ? Math.round(value) : value;
    const result = await driver.execute(
      setpoint.command(level),
      setpoint.expectReply === false ? { expectReply: false } : undefined,
    );

    if (!result.success) {
      throw result.error ?? new Error(`Setting ${setpoint.name} on the ${family} device failed`);
    }
  };

  return {
    get driven() {
      return [...driven].map(({ name }) => name);
    },
    isSelfPowered: SELF_POWERED_FAMILIES.has(family),

    applySetpoint: async (name: string, value: number) => {
      const setpoint = setpoints.find((candidate) => candidate.name === name);
      if (!setpoint) {
        throw new Error(`The ${family} family has no setpoint "${name}"`);
      }

      if (!Number.isFinite(value) || value < setpoint.min || value > setpoint.max) {
        throw new Error(
          `Setpoint ${name} must be between ${setpoint.min} and ${setpoint.max} ${setpoint.unit}`,
        );
      }

      // Recorded before the write, not after: a console that latches the level and then
      // fails its acknowledgement has still latched it. Resting one that never left the
      // host costs a spare zero write; not resting one that landed is the hazard.
      driven.add(setpoint);
      await write(setpoint, value);
    },

    rest: async () => {
      let failure: Error | undefined;

      // One console failure must not leave the setpoints after it driven, so every
      // one is attempted; what did not land stays queued for the next attempt.
      for (const setpoint of [...driven]) {
        try {
          await write(setpoint, setpoint.rest);
          driven.delete(setpoint);
        } catch (error) {
          failure ??= error instanceof Error ? error : new Error(String(error));
        }
      }

      if (failure) {
        throw failure;
      }
    },
  };
}
