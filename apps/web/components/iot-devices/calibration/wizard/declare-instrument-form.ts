import type { IdentityQuestion } from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import type { DefaultValues } from "react-hook-form";
import type { z } from "zod";

import type { BenchInstrumentDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import { zCreateBenchInstrumentDeclarationBody } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import { handshakeMatches } from "@repo/iot";

export type DeclareInstrumentFormValues = z.infer<typeof zCreateBenchInstrumentDeclarationBody>;

/** What the port said the last time the operator pressed Send, with what it was asked. */
export type IdentityAsked =
  | { kind: "idle" }
  | { kind: "answered"; question: IdentityQuestion; lines: string[] }
  | { kind: "failed"; message: string };

export const NOT_ASKED: IdentityAsked = { kind: "idle" };

/**
 * The contract's own rules, so a declaration the dialog accepts is one the API stores, plus the
 * role's: a later Connect only tries a declaration whose identity text carries its handshake.
 */
export function declareInstrumentFormSchema(handshake: string, missingHandshake: string) {
  return zCreateBenchInstrumentDeclarationBody.superRefine((values, ctx) => {
    if (!handshakeMatches(values.identityText, handshake)) {
      ctx.addIssue({ code: "custom", message: missingHandshake, path: ["identityText"] });
    }
  });
}

/**
 * An unknown port is first probed at 115200 baud, so that is where declaring starts. Whether the
 * instrument is a reference has no default: the operator has to say.
 */
export const DECLARE_INSTRUMENT_DEFAULTS: DefaultValues<DeclareInstrumentFormValues> = {
  name: "",
  identityCommand: "",
  identityText: "",
  baudRate: 115200,
  lineEnding: "lf",
  setpoints: [],
  readings: [],
  safeCommand: "",
};

export const EMPTY_DECLARED_SETPOINT: DeclareInstrumentFormValues["setpoints"][number] = {
  name: "",
  unit: "",
  command: "",
  min: 0,
  max: 1,
  decimals: 3,
};

export const EMPTY_DECLARED_READING: DeclareInstrumentFormValues["readings"][number] = {
  name: "",
  unit: "",
  command: "",
  pattern: "",
};

/** A saved declaration as the form edits it: its latest revision, in the lab that owns it. */
export function declarationFormValues(
  declaration: BenchInstrumentDeclaration,
): DeclareInstrumentFormValues {
  const {
    name,
    identityCommand,
    identityText,
    baudRate,
    lineEnding,
    setpoints,
    readings,
    isReference,
    safeCommand,
  } = declaration.latestRevision;

  return {
    name,
    identityCommand,
    identityText,
    baudRate,
    lineEnding,
    setpoints,
    readings,
    isReference,
    safeCommand,
    organizationId: declaration.organizationId,
  };
}
