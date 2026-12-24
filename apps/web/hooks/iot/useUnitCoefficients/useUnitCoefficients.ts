"use client";

import { useEffect, useState } from "react";

import type { IDeviceDriver, StoredCoefficients } from "@repo/iot";
import { isSensorFamily, readStoredCoefficients } from "@repo/iot";

/** The unit on the port, by its own driver and the family it identified as. */
interface ConnectedUnit {
  driver: IDeviceDriver;
  family: string;
}

interface HeldCoefficients {
  driver: IDeviceDriver;
  coefficients: StoredCoefficients;
}

/**
 * What a unit reports holding, read once when it connects. A unit that cannot report, or does
 * not answer, holds nothing here, so the Review compares with the platform's record alone.
 */
export function useUnitCoefficients(
  unit: ConnectedUnit | undefined,
): StoredCoefficients | undefined {
  const [held, setHeld] = useState<HeldCoefficients | null>(null);
  const driver = unit?.driver;
  // The platform registers families the device package has no driver for; those report nothing.
  const family = unit !== undefined && isSensorFamily(unit.family) ? unit.family : undefined;

  useEffect(() => {
    if (driver === undefined || family === undefined) return;

    let isCurrent = true;
    readStoredCoefficients(driver, family)
      .then((coefficients) => {
        if (isCurrent) setHeld({ driver, coefficients });
      })
      .catch((error: unknown) => {
        console.error("The unit could not report its stored coefficients:", error);
      });

    return () => {
      isCurrent = false;
    };
  }, [driver, family]);

  return held !== null && held.driver === driver ? held.coefficients : undefined;
}
