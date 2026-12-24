"use client";

import { PortFlashingError } from "@/hooks/iot/useBenchFlash/running-flashes";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  BenchInstrumentDeclaration,
  BenchInstrumentLineEnding,
  CalibrationRigDeclaration,
} from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { RigDeclarationRef } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { RecordedBenchInstrumentList } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import type {
  BenchInstrument,
  CaptureProcedure,
  DeviceSetpointTarget,
  IDeviceDriver,
  IReopenableTransportAdapter,
  ITransportAdapter,
  RigBinding,
} from "@repo/iot";
import {
  DECLARED_MODEL_PREFIX,
  DUT_ROLE,
  GENERIC_SERIAL_DEFAULTS,
  askPort,
  bindBenchInstrument,
  bindDeviceName,
  bindDeviceSetpoints,
  declarationsForHandshake,
  handshakeMatches,
  identifyBenchInstrument,
  identifyDeclaredInstrument,
  requiredRoles,
} from "@repo/iot";
import { ChooserClosedError } from "@repo/iot/transport/web";

import { openSerialPort } from "../useIotCommunication/useIotCommunication";

/**
 * A declared instrument as the Connect step names it, by the lab's name with the lab that owns
 * it, and as the run records it, by the revision whose commands it was sent.
 */
export interface RigDeclaration {
  id: string;
  revision: number;
  name: string;
  /** Null once the lab that declared it was deleted. */
  organizationId: string | null;
  /** Known when the revision was read through the calibration; absent for a personal workspace. */
  organizationName?: string | null;
}

/** A revision a role may connect to, with the organization that declared it. */
type DeclaredCandidate = Omit<CalibrationRigDeclaration, "organizationName"> & {
  organizationName?: string | null;
};

/** The latest revision of a saved declaration, which a role that names no revision may connect to. */
interface SavedCandidate extends DeclaredCandidate {
  saved: BenchInstrumentDeclaration;
}

/** The saved declarations a role's port is asked for, in the order it is asked. */
function savedCandidatesFor(
  declarations: readonly BenchInstrumentDeclaration[],
  handshake: string,
): SavedCandidate[] {
  return declarationsForHandshake(
    declarations.map((saved) => ({
      ...saved.latestRevision,
      organizationId: saved.organizationId,
      saved,
    })),
    handshake,
  );
}

function rigDeclarationOf(candidate: DeclaredCandidate): RigDeclaration {
  return {
    id: candidate.declarationId,
    revision: candidate.revision,
    name: candidate.name,
    organizationId: candidate.organizationId,
    organizationName: candidate.organizationName,
  };
}

function isRevision(candidate: DeclaredCandidate, ref: RigDeclarationRef): boolean {
  return candidate.declarationId === ref.id && candidate.revision === ref.revision;
}

/** The declared revision a role names, as the Connect step tells the operator what to plug in. */
export interface NamedRevision {
  revision: number;
  /** Absent until the revision is read through the calibration, and for one that cannot be. */
  name?: string;
  isLoading: boolean;
}

function namedRevisionOf(
  ref: RigDeclarationRef,
  loaded: readonly CalibrationRigDeclaration[],
  isLoading: boolean,
): NamedRevision {
  const found = loaded.find((candidate) => isRevision(candidate, ref));

  return { revision: ref.revision, name: found?.name, isLoading: found === undefined && isLoading };
}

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
      declaration?: RigDeclaration;
    }
  | { kind: "mismatch"; model: string; reply: string; declaration?: RigDeclaration }
  /** The declared model under another name, held open until the operator accepts or releases it. */
  | { kind: "nameMismatch"; model: string; reply: string; declaration?: RigDeclaration }
  | { kind: "unrecognised"; replies: string[] }
  /** The port answered as none of the declarations saved for its role, each kept to be edited. */
  | {
      kind: "declarationsUnanswered";
      declarations: BenchInstrumentDeclaration[];
      replies: string[];
    }
  /** A role naming a revision whose port did not answer as it; no other declaration can stand in. */
  | { kind: "namedUnanswered"; replies: string[] }
  | { kind: "failed"; message: string };

export interface RigRole {
  role: string;
  handshake: string;
  /** A run aborts without it; an optional step's role is not one. */
  required: boolean;
  status: RigRoleStatus;
  named?: NamedRevision;
}

/** Something on the bench that did not go back to its safe state. */
export interface RestFailure {
  /** What the operator knows it by: a declared instrument's name, a model, or the device's own name. */
  name: string;
  /** It drove a light, and nothing says the light went out since. */
  mayStillBeOn: boolean;
  /** Absent for a device that was gone before the bench was rested. */
  message?: string;
}

/** The device under test, as the bench rests it. */
interface DrivenDevice {
  name: string;
  setpoint: DeviceSetpointTarget;
  isLost: boolean;
}

interface DeclaredRole {
  role: string;
  handshake: string;
  model: string | undefined;
  /** The declared revision the role names, whose commands are the only ones its port is sent. */
  declaration: RigDeclarationRef | undefined;
  required: boolean;
}

interface ConnectedInstrument {
  instrument: BenchInstrument;
  transport: ITransportAdapter;
}

interface HeldInstrument extends ConnectedInstrument {
  reply: string;
  serial: string | undefined;
  declaration?: RigDeclaration;
}

/** One identity command as the Declare instrument dialog sends it. */
export interface IdentityQuestion {
  command: string;
  baudRate: number;
  lineEnding: BenchInstrumentLineEnding;
}

interface FoundInstrument {
  instrument: BenchInstrument;
  reply: string;
  serial?: string;
  transport: IReopenableTransportAdapter;
  declaration?: RigDeclaration;
}

const IDLE: RigRoleStatus = { kind: "idle" };

const UNNAMED_DEVICE = "device";

async function releasePort(transport: ITransportAdapter | undefined): Promise<void> {
  await transport?.disconnect().catch(() => undefined);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function declaredRolesOf(procedure: CaptureProcedure | undefined): DeclaredRole[] {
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
            // A role naming a declaration takes that instrument and no other, as one naming a model does.
            model:
              instrument.declaration === undefined
                ? instrument.model
                : `${DECLARED_MODEL_PREFIX}${instrument.declaration.id}`,
            declaration: instrument.declaration,
            required: runNeeds.has(instrument.role),
          },
        ],
  );
}

function signatureOf(declaredRoles: DeclaredRole[]): string {
  return declaredRoles
    .map(
      (entry) =>
        `${entry.role}:${entry.handshake}:${entry.model ?? ""}:${entry.declaration?.revision ?? ""}`,
    )
    .join("|");
}

/** The same for two procedures that share a rig, so what is connected for one serves the other. */
export function rigSignature(procedure: CaptureProcedure | undefined): string {
  return signatureOf(declaredRolesOf(procedure));
}

function logRestFailures(failures: readonly RestFailure[]): void {
  if (failures.length > 0) {
    console.error("The bench could not be returned to rest:", failures);
  }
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

  /** The declared instruments a role may resolve to, from every organization the operator is in. */
  declarations?: readonly BenchInstrumentDeclaration[];

  /** The revisions the rig's roles name, read through the calibration whoever's bench this is. */
  rigDeclarations?: readonly CalibrationRigDeclaration[];

  isReadingRigDeclarations?: boolean;

  /** What the device under test calls itself. */
  deviceName?: string;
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
  /** Send one identity command to the port an unrecognised role was given, and nowhere else. */
  askRole(role: string, question: IdentityQuestion): Promise<string[]>;
  /** Bind a declaration just saved to the port it was declared from. */
  connectDeclaration(role: string, declaration: BenchInstrumentDeclaration): Promise<void>;
  /** Ask a named role's port again for the revision it names, without asking for a port. */
  retryRole(role: string): Promise<void>;
  /** Bind a unit held under another name to its role; the bench never renames it. */
  acceptRole(role: string): void;
  disconnectRole(role: string): Promise<void>;
  /** What did not go back to its safe state, for the page to name until that role is back. */
  restFailures: readonly RestFailure[];
  /**
   * Return every connected instrument to a safe state, keeping the ports open for a retry, and
   * say what did not go: a light lost while it was driven is named until its role is connected
   * again or the bench closes. A device being released keeps its power, and so its light.
   */
  rest(options?: { isReleasingDevice?: boolean }): Promise<RestFailure[]>;
  /** rest(), then close every port and forget them. */
  shutdownAll(): Promise<RestFailure[]>;
} {
  const { t } = useTranslation("iot");
  const shutdownOnUnmountRef = useRef(true);
  shutdownOnUnmountRef.current = options?.shutdownOnUnmount ?? true;
  // Read at connect time, so a declaration saved a moment ago is already a candidate.
  const declarationsRef = useRef<readonly BenchInstrumentDeclaration[]>([]);
  declarationsRef.current = options?.declarations ?? [];
  const rigDeclarations = options?.rigDeclarations;
  const isReadingRigDeclarations = options?.isReadingRigDeclarations ?? false;
  const rigDeclarationsRef = useRef<readonly CalibrationRigDeclaration[]>([]);
  rigDeclarationsRef.current = rigDeclarations ?? [];

  const [statuses, setStatuses] = useState<ReadonlyMap<string, RigRoleStatus>>(new Map());
  const [connected, setConnected] = useState<ReadonlyMap<string, ConnectedInstrument>>(new Map());
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const heldRef = useRef(new Map<string, HeldInstrument>());
  // A port nothing recognised, closed but kept, so a declaration is tried on that port and no other.
  const unrecognisedRef = useRef(new Map<string, IReopenableTransportAdapter>());
  const releasingRef = useRef(new Map<string, Promise<void>>());
  // Instruments a run drove that have not taken their safe command since.
  const drivenRef = useRef(new Set<BenchInstrument>());
  const lostLightsRef = useRef(new Map<string, RestFailure>());
  const [failuresByRole, setFailuresByRole] = useState<ReadonlyMap<string, RestFailure>>(new Map());
  // Bumped by shutdownAll so a connect already in flight cannot bind its port afterwards.
  const generationRef = useRef(0);

  const declaredRoles = useMemo(() => declaredRolesOf(procedure), [procedure]);

  const roles = useMemo<RigRole[]>(
    () =>
      declaredRoles.map((declared) => ({
        ...declared,
        status: statuses.get(declared.role) ?? IDLE,
        named:
          declared.declaration &&
          namedRevisionOf(declared.declaration, rigDeclarations ?? [], isReadingRigDeclarations),
      })),
    [declaredRoles, statuses, rigDeclarations, isReadingRigDeclarations],
  );

  // One binding per connected device, so resting it knows which setpoints the run drove.
  // It takes over what a device lost while lit was left with, so the light is switched off.
  const drivenDeviceRef = useRef<DrivenDevice | undefined>(undefined);
  const dutSetpoint = useMemo(
    () => (dut ? bindDeviceSetpoints(dut, drivenDeviceRef.current?.setpoint.driven) : undefined),
    [dut],
  );
  const { current: previousDevice } = drivenDeviceRef;
  const wasLostWhileLit =
    dut === undefined &&
    previousDevice?.setpoint.isSelfPowered &&
    previousDevice.setpoint.driven.length > 0;
  if (wasLostWhileLit) {
    drivenDeviceRef.current = { ...previousDevice, isLost: true };
  } else {
    drivenDeviceRef.current = dutSetpoint && {
      name: options?.deviceName ?? UNNAMED_DEVICE,
      setpoint: dutSetpoint,
      isLost: false,
    };
  }

  const dutName = useMemo(() => (dut ? bindDeviceName(dut) : undefined), [dut]);

  const bindings = useMemo(() => {
    // Noted before the write, as a light may have taken a setpoint whose write then failed.
    const driveWith = (instrument: BenchInstrument) => (name: string, value: number) => {
      drivenRef.current.add(instrument);
      return instrument.applySetpoint(name, value);
    };

    const rig: Partial<Record<string, RigBinding>> = {};

    if (dut) {
      rig[DUT_ROLE] = {
        read: dut,
        ...(dutSetpoint ? { setpoint: dutSetpoint } : {}),
        ...(dutName ? { name: dutName } : {}),
      };
    }

    for (const [role, { instrument }] of connected) {
      const binding = bindBenchInstrument(instrument);
      rig[role] = {
        ...binding,
        ...(binding.setpoint ? { setpoint: { applySetpoint: driveWith(instrument) } } : {}),
      };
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
              declaration: status.declaration && {
                id: status.declaration.id,
                revision: status.declaration.revision,
              },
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

  /** Names what a role left on, or stops naming the role. */
  const nameFailure = useCallback((role: string, failure: RestFailure | null) => {
    setFailuresByRole((previous) => {
      if (failure === null && !previous.has(role)) {
        return previous;
      }

      const next = new Map(previous);
      next.delete(role);
      return failure === null ? next : next.set(role, failure);
    });
  }, []);

  const restDevice = useCallback(async (): Promise<RestFailure | null> => {
    const { current: device } = drivenDeviceRef;
    if (!device) {
      return null;
    }

    const { name, setpoint, isLost } = device;
    if (isLost) {
      return { name, mayStillBeOn: true };
    }

    try {
      await setpoint.rest();
      return null;
    } catch (error) {
      // Only what a run drove is written to at rest, and the cable that powers it is still in.
      return { name, mayStillBeOn: true, message: messageOf(error) };
    }
  }, []);

  // A device lost with its light on is named at once. One connected after it is sent zero, which
  // does no harm to another unit, and is named only when that fails.
  useEffect(() => {
    if (dut) {
      lostLightsRef.current.delete(DUT_ROLE);
    }
    void restDevice().then((failure) =>
      nameFailure(DUT_ROLE, failure ?? lostLightsRef.current.get(DUT_ROLE) ?? null),
    );
  }, [dut, nameFailure, restDevice]);

  /** Sends an instrument its safe command. */
  const restInstrument = useCallback(
    async (instrument: BenchInstrument): Promise<RestFailure | null> => {
      try {
        await instrument.shutdown();
        drivenRef.current.delete(instrument);
        return null;
      } catch (error) {
        return {
          name: instrument.label ?? instrument.model,
          mayStillBeOn: drivenRef.current.has(instrument),
          message: messageOf(error),
        };
      }
    },
    [],
  );

  const disconnectRole = useCallback(
    (role: string): Promise<void> => {
      const entry = connectedRef.current.get(role) ?? heldRef.current.get(role);
      // Closing a port fires its own status callback, which asks for this again.
      if (!entry || releasingRef.current.has(role)) {
        return Promise.resolve();
      }

      // Taken out before the next render, so the bench is not rested through a closed port.
      const stillConnected = new Map(connectedRef.current);
      stillConnected.delete(role);
      connectedRef.current = stillConnected;
      heldRef.current.delete(role);
      dropRole(role);

      const release = (async () => {
        const failure = await restInstrument(entry.instrument);
        const lostLight = failure?.mayStillBeOn ? failure : null;
        if (lostLight) {
          lostLightsRef.current.set(role, lostLight);
        }
        nameFailure(role, lostLight);
        await releasePort(entry.transport);
        releasingRef.current.delete(role);
      })();
      releasingRef.current.set(role, release);
      return release;
    },
    [dropRole, nameFailure, restInstrument],
  );

  const reporterFor = useCallback((role: string, generation: number) => {
    return (status: RigRoleStatus) => {
      if (generation !== generationRef.current) {
        return;
      }
      setStatuses((previous) => new Map(previous).set(role, status));
    };
  }, []);

  // One rule for a built-in and a declared instrument alike: the reply must carry the role's
  // handshake, and a role that names a model takes that model and no other.
  const bindFound = useCallback(
    async (declared: DeclaredRole, generation: number, found: FoundInstrument) => {
      const { role } = declared;
      const report = reporterFor(role, generation);
      const { instrument, reply, serial, transport, declaration } = found;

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
        report({ kind: "mismatch", model: instrument.model, reply, declaration });
        return;
      }

      if (generation !== generationRef.current) {
        await instrument.destroy();
        await releasePort(transport);
        return;
      }

      // A port that reports itself gone is not necessarily closed: the adapter says so on
      // a read-loop error while the writer still works, so the instrument is shut down and
      // the port released rather than merely forgotten.
      transport.onStatusChanged((isConnected) => {
        if (!isConnected) {
          void disconnectRole(role);
        }
      });

      lostLightsRef.current.delete(role);
      nameFailure(role, null);

      if (canBeAcceptedByHand) {
        heldRef.current.set(role, { instrument, transport, reply, serial, declaration });
        report({ kind: "nameMismatch", model: instrument.model, reply, declaration });
        return;
      }

      setConnected((previous) => new Map(previous).set(role, { instrument, transport }));
      report({
        kind: "connected",
        model: instrument.model,
        reply,
        acceptedByOperator: false,
        serial,
        declaration,
      });
    },
    [disconnectRole, nameFailure, reporterFor],
  );

  const holdUnrecognised = useCallback(
    async (
      role: string,
      generation: number,
      transport: IReopenableTransportAdapter,
      status: RigRoleStatus,
    ) => {
      await releasePort(transport);
      if (generation !== generationRef.current) {
        return;
      }
      unrecognisedRef.current.set(role, transport);
      reporterFor(role, generation)(status);
    },
    [reporterFor],
  );

  const connectRole = useCallback(
    async (role: string) => {
      const declared = declaredRoles.find((entry) => entry.role === role);
      if (!declared) {
        return;
      }

      const generation = generationRef.current;
      const report = reporterFor(role, generation);
      const statusBefore = statuses.get(role) ?? IDLE;
      const heldBefore = unrecognisedRef.current.get(role);
      unrecognisedRef.current.delete(role);
      report({ kind: "connecting" });

      let transport: IReopenableTransportAdapter | undefined;

      try {
        transport = await openSerialPort();
        const identification = await identifyBenchInstrument(transport);

        if (identification.kind === "identified") {
          await bindFound(declared, generation, {
            instrument: identification.instrument,
            reply: identification.reply,
            serial: identification.serial,
            transport,
          });
          return;
        }

        // Declarations stay out of the probe every port gets: only a role whose handshake one
        // of them carries sends its identity command, and only to that role's port. A role that
        // names a revision tries that revision alone, so the run sends the commands its author chose.
        const { declaration: namedRef } = declared;
        const savedCandidates =
          namedRef === undefined
            ? savedCandidatesFor(declarationsRef.current, declared.handshake)
            : [];
        const candidates: DeclaredCandidate[] =
          namedRef === undefined
            ? savedCandidates
            : rigDeclarationsRef.current.filter((candidate) => isRevision(candidate, namedRef));
        const declaredIdentification = await identifyDeclaredInstrument(transport, candidates);
        transport = declaredIdentification.transport;

        if (declaredIdentification.kind === "identified") {
          await bindFound(declared, generation, {
            instrument: declaredIdentification.instrument,
            reply: declaredIdentification.reply,
            transport,
            declaration: rigDeclarationOf(declaredIdentification.declaration),
          });
          return;
        }

        // A role's named revision is not edited from here: a new revision would not be the one
        // the role names.
        const hasSavedCandidates = savedCandidates.length > 0;
        const status: RigRoleStatus =
          namedRef !== undefined
            ? { kind: "namedUnanswered", replies: declaredIdentification.replies }
            : hasSavedCandidates
              ? {
                  kind: "declarationsUnanswered",
                  declarations: savedCandidates.map(({ saved }) => saved),
                  replies: declaredIdentification.replies,
                }
              : { kind: "unrecognised", replies: identification.replies };

        await holdUnrecognised(role, generation, transport, status);
      } catch (error) {
        // Nothing was chosen, so the role and the port held for it are as they were.
        if (error instanceof ChooserClosedError) {
          if (heldBefore !== undefined && generation === generationRef.current) {
            unrecognisedRef.current.set(role, heldBefore);
          }
          report(statusBefore);
          return;
        }

        await releasePort(transport);
        const message =
          error instanceof PortFlashingError
            ? t("iot.devices.firmware.flash.portFlashing")
            : messageOf(error);
        report({ kind: "failed", message });
      }
    },
    [bindFound, declaredRoles, holdUnrecognised, reporterFor, statuses, t],
  );

  const askRole = useCallback(async (role: string, question: IdentityQuestion) => {
    const held = unrecognisedRef.current.get(role);
    if (!held) {
      throw new Error(`No port is held for ${role}`);
    }

    const transport = await held.reopen({
      ...GENERIC_SERIAL_DEFAULTS,
      baudRate: question.baudRate,
    });
    unrecognisedRef.current.set(role, transport);

    try {
      return await askPort(transport, question.command, question.lineEnding);
    } finally {
      await releasePort(transport);
    }
  }, []);

  // A port nothing recognised is asked again for these candidates, and no other port is.
  const identifyHeld = useCallback(
    async (
      role: string,
      candidates: DeclaredCandidate[],
      unanswered: (replies: string[]) => RigRoleStatus,
    ) => {
      const declared = declaredRoles.find((entry) => entry.role === role);
      const held = unrecognisedRef.current.get(role);
      if (!declared || !held) {
        return;
      }

      const generation = generationRef.current;
      const report = reporterFor(role, generation);
      unrecognisedRef.current.delete(role);
      report({ kind: "connecting" });

      let transport: IReopenableTransportAdapter | undefined = held;

      try {
        const identification = await identifyDeclaredInstrument(transport, candidates);
        transport = identification.transport;

        if (identification.kind === "unrecognised") {
          await holdUnrecognised(role, generation, transport, unanswered(identification.replies));
          return;
        }

        await bindFound(declared, generation, {
          instrument: identification.instrument,
          reply: identification.reply,
          transport,
          declaration: rigDeclarationOf(identification.declaration),
        });
      } catch (error) {
        await releasePort(transport);
        report({ kind: "failed", message: messageOf(error) });
      }
    },
    [bindFound, declaredRoles, holdUnrecognised, reporterFor],
  );

  const connectDeclaration = useCallback(
    async (role: string, declaration: BenchInstrumentDeclaration) => {
      const declared = declaredRoles.find((entry) => entry.role === role);
      if (!declared) {
        return;
      }

      // The same rule a later Connect applies, so a declaration that connects now connects again.
      const candidates = savedCandidatesFor([declaration], declared.handshake);
      const others = savedCandidatesFor(
        declarationsRef.current.filter(({ id }) => id !== declaration.id),
        declared.handshake,
      );

      // Kept on the port it was declared from, so the operator edits it rather than declaring it
      // twice. The others saved for the role stay beside it, or they could be edited only after
      // another Connect.
      await identifyHeld(role, candidates, (replies) => ({
        kind: "declarationsUnanswered",
        declarations: [declaration, ...others.map(({ saved }) => saved)],
        replies,
      }));
    },
    [declaredRoles, identifyHeld],
  );

  // Read at the time of asking, so a revision that has loaded since the first Connect is tried.
  const retryRole = useCallback(
    async (role: string) => {
      const namedRef = declaredRoles.find((entry) => entry.role === role)?.declaration;
      if (namedRef === undefined) {
        return;
      }

      await identifyHeld(
        role,
        rigDeclarationsRef.current.filter((candidate) => isRevision(candidate, namedRef)),
        (replies) => ({ kind: "namedUnanswered", replies }),
      );
    },
    [declaredRoles, identifyHeld],
  );

  const acceptRole = useCallback((role: string) => {
    const held = heldRef.current.get(role);
    // A port pulled while the operator was deciding has already let the unit go.
    if (!held) {
      return;
    }

    heldRef.current.delete(role);

    const { instrument, transport, reply, serial, declaration } = held;
    setConnected((previous) => new Map(previous).set(role, { instrument, transport }));
    setStatuses((previous) =>
      new Map(previous).set(role, {
        kind: "connected",
        model: instrument.model,
        reply,
        acceptedByOperator: true,
        serial,
        declaration,
      }),
    );
  }, []);

  // Every instrument is attempted and every failure named: a lamp that would not go to
  // zero is exactly what the operator has to hear about.
  const restAll = useCallback(
    async (
      entries: readonly (readonly [string, ConnectedInstrument])[],
      isReleasingDevice = false,
    ) => {
      const failures = new Map<string, RestFailure>();

      // The device first: its port belongs to the connection hook, which releases it only
      // once this hook is done, so its rest must not queue behind the bench's serial writes.
      const deviceFailure = await restDevice();
      if (deviceFailure) {
        failures.set(DUT_ROLE, deviceFailure);
      }
      if (deviceFailure && isReleasingDevice) {
        lostLightsRef.current.set(DUT_ROLE, deviceFailure);
      }

      for (const [role, { instrument }] of entries) {
        const failure = await restInstrument(instrument);
        if (failure) {
          failures.set(role, failure);
        }
      }

      // A port dropped just now names its light only once its safe command has failed.
      await Promise.all(releasingRef.current.values());

      // A device gone by now went dark with its cable.
      if (!drivenDeviceRef.current) {
        failures.delete(DUT_ROLE);
      }
      lostLightsRef.current.forEach((lost, role) => failures.set(role, lost));

      setFailuresByRole((previous) => (previous.size + failures.size === 0 ? previous : failures));
      return [...failures.values()];
    },
    [restDevice, restInstrument],
  );

  const rest = useCallback(
    (options?: { isReleasingDevice?: boolean }) =>
      restAll([...connectedRef.current], options?.isReleasingDevice),
    [restAll],
  );

  // One teardown at a time: the wizard's close, the unmount behind it and a change of
  // procedure can each ask for it, and the ports are rested and released exactly once.
  const shutdownRef = useRef<Promise<RestFailure[]> | null>(null);

  const shutdownAll = useCallback((): Promise<RestFailure[]> => {
    if (shutdownRef.current) {
      return shutdownRef.current;
    }

    const entries = [...connectedRef.current.entries(), ...heldRef.current.entries()];
    connectedRef.current = new Map();
    heldRef.current = new Map();
    unrecognisedRef.current = new Map();
    generationRef.current += 1;

    setConnected(new Map());
    setStatuses(new Map());

    const shutdown = (async () => {
      const failures = await restAll(entries);

      // Closing a port reports the close through the same callback a pulled cable uses,
      // which asks for the role to be released again. The instruments are rested by now,
      // so that second release could only write to a port that is already gone.
      for (const [role] of entries) {
        releasingRef.current.set(role, Promise.resolve());
      }
      await Promise.all(entries.map(([, entry]) => releasePort(entry.transport)));
      for (const [role] of entries) {
        releasingRef.current.delete(role);
      }

      lostLightsRef.current.clear();
      drivenRef.current.clear();
      if (drivenDeviceRef.current?.isLost) {
        drivenDeviceRef.current = undefined;
      }
      shutdownRef.current = null;
      return failures;
    })();

    shutdownRef.current = shutdown;
    return shutdown;
  }, [restAll]);

  const shutdownAllRef = useRef(shutdownAll);
  shutdownAllRef.current = shutdownAll;

  // A rig the procedure no longer declares is torn down rather than carried into the
  // next definition, where a role of the same name may want a different instrument.
  const signature = signatureOf(declaredRoles);

  const previousSignatureRef = useRef(signature);

  useEffect(() => {
    if (previousSignatureRef.current === signature) {
      return;
    }
    previousSignatureRef.current = signature;
    void shutdownAllRef.current().then(logRestFailures);
  }, [signature]);

  // Walking away from the wizard must not leave the lamp driving current.
  useEffect(() => {
    return () => {
      if (!shutdownOnUnmountRef.current) {
        return;
      }
      void shutdownAllRef.current().then(logRestFailures);
    };
  }, []);

  const restFailures = useMemo(() => [...failuresByRole.values()], [failuresByRole]);

  return {
    roles,
    bindings,
    instruments,
    restFailures,
    hasEveryRequiredRole,
    isConnecting,
    connectRole,
    askRole,
    connectDeclaration,
    retryRole,
    acceptRole,
    disconnectRole,
    rest,
    shutdownAll,
  };
}
