"use client";

import { useEffect, useRef, useState } from "react";

import type { AmbitDeviceState, IDeviceDriver } from "@repo/iot";
import { AmbitDriver } from "@repo/iot";

export type StoredConfigurationRead =
  /** Another family, or a session that measures nothing, records what it did before. */
  | { kind: "notNeeded" }
  | { kind: "reading" }
  | { kind: "read"; state: AmbitDeviceState }
  | { kind: "failed"; message: string };

type Settled = Extract<StoredConfigurationRead, { kind: "read" | "failed" }>;

interface Attempt {
  driver: AmbitDriver;
  attempt: number;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Restarts a connected Ambit once and reads what it holds, for the run's state before the
 * session. A new unit on the port is a new driver, and is read again.
 */
export function useAmbitStoredConfiguration(driver: IDeviceDriver | undefined, enabled: boolean) {
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<(Attempt & { read: Settled }) | null>(null);

  // A restart costs the unit up to 20 seconds, so a strict-mode remount must not start a second one.
  const startedRef = useRef<Attempt | null>(null);

  const ambit = enabled && driver instanceof AmbitDriver ? driver : undefined;

  useEffect(() => {
    if (ambit === undefined) return;

    const started = startedRef.current;
    if (started?.driver === ambit && started.attempt === attempt) return;
    startedRef.current = { driver: ambit, attempt };

    void ambit.readDeviceState().then(
      (state) => setOutcome({ driver: ambit, attempt, read: { kind: "read", state } }),
      (error: unknown) =>
        setOutcome({ driver: ambit, attempt, read: { kind: "failed", message: messageOf(error) } }),
    );
  }, [ambit, attempt]);

  const isCurrent =
    outcome !== null && outcome.driver === ambit && outcome.attempt === attempt;
  const settled = isCurrent ? outcome.read : null;
  const read: StoredConfigurationRead =
    ambit === undefined ? { kind: "notNeeded" } : (settled ?? { kind: "reading" });

  return {
    read,
    retry: () => setAttempt((previous) => previous + 1),
  };
}
