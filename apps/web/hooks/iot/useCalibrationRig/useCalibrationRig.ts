"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { RecordedBenchInstrumentList } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type {
  BenchInstrument,
  CaptureProcedure,
  IDeviceDriver,
  ITransportAdapter,
  RigBinding,
} from "@repo/iot";
import {
  DUT_ROLE,
  bindBenchInstrument,
  bindDeviceName,
  bindDeviceSetpoints,
  handshakeMatches,
  identifyBenchInstrument,
  requiredRoles,
  shutdownRig,
} from "@repo/iot";

import { openSerialPort } from "../useIotCommunication/useIotCommunication";

export type RigRoleStatus =
  | { kind: "idle" }
  | { kind: "connecting" }
  | {
      kind: "connected";
      model: string;
      reply: string;
      /** A unit of the right model that did not answer to the role's name. */
      acceptedByOperator: boolean;
      serial?: string;
    }
  | { kind: "mismatch"; model: string; reply: string }
  /** The declared model under another name, held open until the operator accepts or releases it. */
  | { kind: "nameMismatch"; model: string; reply: string }
  | { kind: "unrecognised"; replies: string[] }
  | { kind: "failed"; message: string };

export interface RigRole {
  role: string;
  handshake: string;
  /** A run aborts without it; an optional step's role is not one. */
  required: boolean;
  status: RigRoleStatus;
}

interface DeclaredRole {
  role: string;
  handshake: string;
  model: string | undefined;
  required: boolean;
}

interface ConnectedInstrument {
  instrument: BenchInstrument;
  transport: ITransportAdapter;
}

interface HeldInstrument extends ConnectedInstrument {
  reply: string;
}

const IDLE: RigRoleStatus = { kind: "idle" };

async function releasePort(transport: ITransportAdapter | undefined): Promise<void> {
  await transport?.disconnect().catch(() => undefined);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The bench around the device under test: a lamp supply and a reference sensor, each on a
 * serial port of its own, bound to the role its procedure declared by identity handshake.
 */
export interface CalibrationRigOptions {
  /**
   * Off for a caller that has to stop a running procedure before the bench may be rested;
   * that caller calls shutdownAll itself, once the interpreter has let go.
   */
  shutdownOnUnmount?: boolean;
}

export function useCalibrationRig(
  procedure: CaptureProcedure | undefined,
  dut: IDeviceDriver | undefined,
  options?: CalibrationRigOptions,
): {
  roles: RigRole[];
  /** The rig as the interpreter takes it: the device under test plus every connected role. */
  bindings: Partial<Record<string, RigBinding>>;
  /** Every declared role as the run records it, connected or not. */
  instruments: RecordedBenchInstrumentList;
  hasEveryRequiredRole: boolean;
  isConnecting: boolean;
  connectRole(role: string): Promise<void>;
  /** Bind a unit held under another name to its role; the bench never renames it. */
  acceptRole(role: string): void;
  disconnectRole(role: string): Promise<void>;
  /** Return every connected instrument to a safe state, keeping the ports open for a retry. */
  rest(): Promise<void>;
  /** rest(), then close every port and forget them. */
  shutdownAll(): Promise<void>;
} {
  const shutdownOnUnmountRef = useRef(true);
  shutdownOnUnmountRef.current = options?.shutdownOnUnmount ?? true;

  const [statuses, setStatuses] = useState<ReadonlyMap<string, RigRoleStatus>>(new Map());
  const [connected, setConnected] = useState<ReadonlyMap<string, ConnectedInstrument>>(new Map());
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const heldRef = useRef(new Map<string, HeldInstrument>());
  const releasingRef = useRef(new Set<string>());
  // Bumped by shutdownAll so a connect already in flight cannot bind its port afterwards.
  const generationRef = useRef(0);

  const declaredRoles = useMemo<DeclaredRole[]>(() => {
    if (!procedure) {
      return [];
    }

    const runNeeds = new Set(requiredRoles(procedure));

    return procedure.instruments.flatMap((instrument) =>
      instrument.role === DUT_ROLE || instrument.handshake === undefined
        ? []
        : [
            {
              role: instrument.role,
              handshake: instrument.handshake,
              model: instrument.model,
              required: runNeeds.has(instrument.role),
            },
          ],
    );
  }, [procedure]);

  const roles = useMemo<RigRole[]>(
    () =>
      declaredRoles.map((declared) => ({
        ...declared,
        status: statuses.get(declared.role) ?? IDLE,
      })),
    [declaredRoles, statuses],
  );

  // One binding per connected device, so resting it knows which setpoints the run drove.
  const dutSetpoint = useMemo(() => (dut ? bindDeviceSetpoints(dut) : undefined), [dut]);
  const dutSetpointRef = useRef(dutSetpoint);
  dutSetpointRef.current = dutSetpoint;

  const dutName = useMemo(() => (dut ? bindDeviceName(dut) : undefined), [dut]);

  const bindings = useMemo(() => {
    const rig: Partial<Record<string, RigBinding>> = {};

    if (dut) {
      rig[DUT_ROLE] = {
        read: dut,
        ...(dutSetpoint ? { setpoint: dutSetpoint } : {}),
        ...(dutName ? { name: dutName } : {}),
      };
    }

    for (const [role, entry] of connected) {
      rig[role] = bindBenchInstrument(entry.instrument);
    }

    return rig;
  }, [connected, dut, dutName, dutSetpoint]);

  const instruments = useMemo<RecordedBenchInstrumentList>(
    () =>
      roles.map(({ role, status }) =>
        status.kind === "connected"
          ? {
              role,
              connected: true,
              model: status.model,
              identityLine: status.reply,
              acceptedByOperator: status.acceptedByOperator,
              serial: status.serial,
            }
          : { role, connected: false },
      ),
    [roles],
  );

  const isConnecting = roles.some((entry) => entry.status.kind === "connecting");
  const hasEveryRequiredRole = roles.every(
    (entry) => !entry.required || entry.status.kind === "connected",
  );

  const dropRole = useCallback((role: string) => {
    setConnected((previous) => {
      const next = new Map(previous);
      next.delete(role);
      return next;
    });
    setStatuses((previous) => {
      const next = new Map(previous);
      next.delete(role);
      return next;
    });
  }, []);

  const disconnectRole = useCallback(
    async (role: string) => {
      const entry = connectedRef.current.get(role) ?? heldRef.current.get(role);
      // The ref only catches up on the next render, so an in-flight release is tracked here:
      // closing a port fires its own status callback, which asks for this again.
      if (!entry || releasingRef.current.has(role)) {
        return;
      }

      releasingRef.current.add(role);
      heldRef.current.delete(role);
      dropRole(role);

      try {
        await entry.instrument.destroy();
      } catch (error) {
        console.error("Rig disconnect error:", error);
      }
      await releasePort(entry.transport);
      releasingRef.current.delete(role);
    },
    [dropRole],
  );

  const connectRole = useCallback(
    async (role: string) => {
      const declared = declaredRoles.find((entry) => entry.role === role);
      if (!declared) {
        return;
      }

      const generation = generationRef.current;
      const report = (status: RigRoleStatus) => {
        if (generation !== generationRef.current) {
          return;
        }
        setStatuses((previous) => new Map(previous).set(role, status));
      };

      report({ kind: "connecting" });

      let transport: ITransportAdapter | undefined;

      try {
        transport = await openSerialPort();
        const identification = await identifyBenchInstrument(transport);

        if (identification.kind === "unrecognised") {
          await releasePort(transport);
          report({ kind: "unrecognised", replies: identification.replies });
          return;
        }

        const { instrument, reply } = identification;
        const answersToTheRole = handshakeMatches(reply, declared.handshake);
        // A handshake that names one unit of a model says nothing about the model, so a
        // supply answering to a name meant for a reference would otherwise be accepted.
        const isTheDeclaredModel =
          declared.model === undefined || declared.model === instrument.model;
        // Without a declared model, the role's name is all that says what a unit is.
        const canBeAcceptedByHand = !answersToTheRole && declared.model === instrument.model;
        const isRefused = !isTheDeclaredModel || (!answersToTheRole && !canBeAcceptedByHand);

        // A port bound to the wrong role is worse than no port at all.
        if (isRefused) {
          await instrument.destroy();
          await releasePort(transport);
          report({ kind: "mismatch", model: instrument.model, reply });
          return;
        }

        if (generation !== generationRef.current) {
          await instrument.destroy();
          await releasePort(transport);
          return;
        }

        const port = transport;
        // A port that reports itself gone is not necessarily closed: the adapter says so on
        // a read-loop error while the writer still works, so the instrument is shut down and
        // the port released rather than merely forgotten.
        port.onStatusChanged((isConnected) => {
          if (!isConnected) {
            void disconnectRole(role);
          }
        });

        if (canBeAcceptedByHand) {
          heldRef.current.set(role, { instrument, transport: port, reply });
          report({ kind: "nameMismatch", model: instrument.model, reply });
          return;
        }

        setConnected((previous) => new Map(previous).set(role, { instrument, transport: port }));
        report({ kind: "connected", model: instrument.model, reply, acceptedByOperator: false });
      } catch (error) {
        await releasePort(transport);
        report({ kind: "failed", message: messageOf(error) });
      }
    },
    [declaredRoles, disconnectRole],
  );

  const acceptRole = useCallback((role: string) => {
    const held = heldRef.current.get(role);
    // A port pulled while the operator was deciding has already let the unit go.
    if (!held) {
      return;
    }

    heldRef.current.delete(role);

    const { instrument, transport, reply } = held;
    setConnected((previous) => new Map(previous).set(role, { instrument, transport }));
    setStatuses((previous) =>
      new Map(previous).set(role, {
        kind: "connected",
        model: instrument.model,
        reply,
        acceptedByOperator: true,
      }),
    );
  }, []);

  // Every instrument is attempted and every failure named: a lamp that would not go to
  // zero is exactly what the operator has to hear about.
  const restAll = useCallback(async (instruments: BenchInstrument[]) => {
    const failures: string[] = [];

    // The device first: its port belongs to the connection hook, which releases it only
    // once this hook is done, so its rest must not queue behind the bench's serial writes.
    await dutSetpointRef.current?.rest().catch((error: unknown) => {
      failures.push(`device: ${messageOf(error)}`);
    });
    await shutdownRig(instruments).catch((error: unknown) => {
      failures.push(messageOf(error));
    });

    if (failures.length > 0) {
      throw new Error(failures.join("; "));
    }
  }, []);

  const rest = useCallback(
    () => restAll([...connectedRef.current.values()].map((entry) => entry.instrument)),
    [restAll],
  );

  // One teardown at a time: the wizard's close, the unmount behind it and a change of
  // procedure can each ask for it, and the ports are rested and released exactly once.
  const shutdownRef = useRef<Promise<void> | null>(null);

  const shutdownAll = useCallback((): Promise<void> => {
    if (shutdownRef.current) {
      return shutdownRef.current;
    }

    const entries = [...connectedRef.current.entries(), ...heldRef.current.entries()];
    connectedRef.current = new Map();
    heldRef.current = new Map();
    generationRef.current += 1;

    setConnected(new Map());
    setStatuses(new Map());

    const shutdown = (async () => {
      try {
        await restAll(entries.map(([, entry]) => entry.instrument));
      } finally {
        // Closing a port reports the close through the same callback a pulled cable uses,
        // which asks for the role to be released again. The instruments are rested by now,
        // so that second release could only write to a port that is already gone.
        for (const [role] of entries) {
          releasingRef.current.add(role);
        }
        await Promise.all(entries.map(([, entry]) => releasePort(entry.transport)));
        for (const [role] of entries) {
          releasingRef.current.delete(role);
        }
        shutdownRef.current = null;
      }
    })();

    shutdownRef.current = shutdown;
    return shutdown;
  }, [restAll]);

  const shutdownAllRef = useRef(shutdownAll);
  shutdownAllRef.current = shutdownAll;

  // A rig the procedure no longer declares is torn down rather than carried into the
  // next definition, where a role of the same name may want a different instrument.
  const rigSignature = declaredRoles
    .map((entry) => `${entry.role}:${entry.handshake}:${entry.model ?? ""}`)
    .join("|");

  const previousSignatureRef = useRef(rigSignature);

  useEffect(() => {
    if (previousSignatureRef.current === rigSignature) {
      return;
    }
    previousSignatureRef.current = rigSignature;
    void shutdownAllRef.current().catch((error: unknown) => {
      console.error("The bench could not be returned to rest:", error);
    });
  }, [rigSignature]);

  // Walking away from the wizard must not leave the lamp driving current.
  useEffect(() => {
    return () => {
      if (!shutdownOnUnmountRef.current) {
        return;
      }
      void shutdownAllRef.current().catch((error: unknown) => {
        console.error("The bench could not be returned to rest:", error);
      });
    };
  }, []);

  return {
    roles,
    bindings,
    instruments,
    hasEveryRequiredRole,
    isConnecting,
    connectRole,
    acceptRole,
    disconnectRole,
    rest,
    shutdownAll,
  };
}
