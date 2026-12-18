"use client";

import { useEffect, useState } from "react";

import type { IDeviceDriver, SensorFamily, StoredCoefficients } from "@repo/iot";
import { readStoredCoefficients } from "@repo/iot";

interface HeldCoefficients {
  driver: IDeviceDriver;
  coefficients: StoredCoefficients;
}

/**
 * What a unit reports holding, read once when it connects. A unit that cannot report, or does
 * not answer, holds nothing here, so the Review compares with the platform's record alone.
 */
export function useUnitCoefficients(
  driver: IDeviceDriver | undefined,
  family: SensorFamily | null,
): StoredCoefficients | undefined {
  const [held, setHeld] = useState<HeldCoefficients | null>(null);

  useEffect(() => {
    if (driver === undefined || family === null) return;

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
