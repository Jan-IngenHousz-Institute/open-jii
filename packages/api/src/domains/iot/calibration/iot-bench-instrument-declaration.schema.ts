import { z } from "zod";

import { zIdentifier } from "./iot-calibration-procedure.schema.ts";

export const BENCH_INSTRUMENT_BAUD_RATES = [
  1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600,
] as const;

export const MAX_DECLARED_SETPOINTS = 8;
export const MAX_DECLARED_READINGS = 8;
export const MAX_SETPOINT_DECIMALS = 6;

/** The one slot a setpoint's command template fills with the formatted value. */
export const SETPOINT_VALUE_PLACEHOLDER = "{value}";

const MAX_COMMAND_LENGTH = 200;

// A break inside a command would send a second one, past every limit check, ended by
// whatever break was pasted instead of the declared line ending.
const SINGLE_LINE = /^[^\r\n]*$/;

const zCommand = z
  .string()
  .trim()
  .min(1)
  .max(MAX_COMMAND_LENGTH)
  .regex(SINGLE_LINE, "A command must be one line; the line ending is added to it");
const zUnit = z.string().trim().min(1).max(32);

export const zBenchInstrumentBaudRate = z.literal(BENCH_INSTRUMENT_BAUD_RATES);

/** Stored by name; every command the instrument is sent ends with it. */
export const zBenchInstrumentLineEnding = z.enum(["lf", "crlf", "cr"]);

const zDeclaredSetpoint = z
  .object({
    name: zIdentifier,
    unit: zUnit,
    command: zCommand.refine(
      (template) => template.split(SETPOINT_VALUE_PLACEHOLDER).length === 2,
      `The command must hold ${SETPOINT_VALUE_PLACEHOLDER} exactly once`,
    ),
    min: z.number().finite(),
    max: z.number().finite(),
    // A lamp supply must be sent 0.300, never 0.30000000000000004.
    decimals: z.number().int().min(0).max(MAX_SETPOINT_DECIMALS),
  })
  .strict()
  .refine((setpoint) => setpoint.min < setpoint.max, {
    message: "The minimum must be below the maximum",
    path: ["max"],
  });

/**
 * Null when the pattern does not compile. Once it does, an empty alternative appended to it
 * matches the empty string, and the match has one slot per capture group.
 */
function captureGroupCount(pattern: string): number | null {
  try {
    new RegExp(pattern);
  } catch {
    return null;
  }
  return (new RegExp(`(?:${pattern})|`).exec("")?.length ?? 1) - 1;
}

const zReadingPattern = z
  .string()
  .min(1)
  .max(MAX_COMMAND_LENGTH)
  .superRefine((pattern, ctx) => {
    const groups = captureGroupCount(pattern);
    if (groups === null) {
      ctx.addIssue({ code: "custom", message: "The pattern is not a valid regular expression" });
    } else if (groups !== 1) {
      ctx.addIssue({
        code: "custom",
        message: "The pattern must have exactly one capture group, around the number",
      });
    }
  });

const zDeclaredReading = z
  .object({
    name: zIdentifier,
    unit: zUnit,
    command: zCommand,
    pattern: zReadingPattern,
  })
  .strict();

const zDeclarationFields = z.object({
  name: z.string().trim().min(1).max(100),
  identityCommand: zCommand,
  // Plays the part of a rig role's handshake, which is capped the same.
  identityText: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(SINGLE_LINE, "The identity text must be one line"),
  baudRate: zBenchInstrumentBaudRate,
  lineEnding: zBenchInstrumentLineEnding,
  setpoints: z.array(zDeclaredSetpoint).max(MAX_DECLARED_SETPOINTS),
  readings: z.array(zDeclaredReading).max(MAX_DECLARED_READINGS),
  isReference: z
    .boolean()
    .describe(
      "Whether devices are calibrated against its readings. False for an instrument the bench only drives, such as a lamp or a supply, even when it reads back what it was set to.",
    ),
  safeCommand: zCommand,
});

type DeclarationFields = z.infer<typeof zDeclarationFields>;

function refineDeclaration(declaration: DeclarationFields, ctx: z.RefinementCtx): void {
  if (declaration.setpoints.length + declaration.readings.length === 0) {
    ctx.addIssue({
      code: "custom",
      message: "An instrument needs at least one setpoint or reading",
      path: ["setpoints"],
    });
  }

  if (declaration.isReference && declaration.readings.length === 0) {
    ctx.addIssue({
      code: "custom",
      message: "A reference needs at least one reading",
      path: ["isReference"],
    });
  }

  const names = new Set<string>();
  const entries = [
    ...declaration.setpoints.map(({ name }, index) => ({
      name,
      path: ["setpoints", index, "name"],
    })),
    ...declaration.readings.map(({ name }, index) => ({ name, path: ["readings", index, "name"] })),
  ];
  for (const { name, path } of entries) {
    if (names.has(name)) {
      ctx.addIssue({
        code: "custom",
        message: `"${name}" names more than one setpoint or reading`,
        path,
      });
    }
    names.add(name);
  }
}

export const zBenchInstrumentDeclarationContent = zDeclarationFields.superRefine(refineDeclaration);

export const zCreateBenchInstrumentDeclarationBody = zDeclarationFields
  .extend({
    // Defaults to the creator's personal org; the caller must be a member.
    organizationId: z.string().guid().optional(),
  })
  .superRefine(refineDeclaration);

export const zBenchInstrumentDeclarationPathParam = z.object({
  declarationId: z.string().guid(),
});

/** An update is the whole instrument again, stored as the next revision. */
export const zUpdateBenchInstrumentDeclarationInput = zBenchInstrumentDeclarationPathParam
  .extend(zDeclarationFields.shape)
  .superRefine(refineDeclaration);

export const zBenchInstrumentDeclarationRevisionPathParam =
  zBenchInstrumentDeclarationPathParam.extend({
    revision: z.coerce.number().int().positive(),
  });

export const zListBenchInstrumentDeclarationsQuery = z.object({
  organizationId: z.string().guid(),
});

export const zBenchInstrumentDeclarationRevision = zDeclarationFields.extend({
  declarationId: z.string().guid(),
  revision: z.number().int().positive(),
  createdBy: z.string().guid(),
  createdAt: z.string().datetime(),
});

/** One revision a calibration's rig names, read through the calibration by anyone who may read it. */
export const zCalibrationRigDeclarationPathParam =
  zBenchInstrumentDeclarationRevisionPathParam.extend({
    definitionId: z.string().guid(),
  });

export const zCalibrationRigDeclaration = zBenchInstrumentDeclarationRevision.extend({
  /** Null once the organization that declared it was deleted. */
  organizationId: z.string().guid().nullable(),
  /** Absent for a personal workspace, as on a calibration. */
  organizationName: z.string().nullish(),
});

export const zBenchInstrumentDeclarationRevisionSummary = zBenchInstrumentDeclarationRevision.pick({
  revision: true,
  createdBy: true,
  createdAt: true,
});

export const zBenchInstrumentDeclaration = z.object({
  id: z.string().guid(),
  organizationId: z.string().guid(),
  createdBy: z.string().guid(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  latestRevision: zBenchInstrumentDeclarationRevision,
});

export const zBenchInstrumentDeclarationList = z.array(zBenchInstrumentDeclaration);

/** Newest revision first. */
export const zBenchInstrumentDeclarationDetail = zBenchInstrumentDeclaration.extend({
  revisions: z.array(zBenchInstrumentDeclarationRevisionSummary),
});

export type BenchInstrumentBaudRate = z.infer<typeof zBenchInstrumentBaudRate>;
export type BenchInstrumentLineEnding = z.infer<typeof zBenchInstrumentLineEnding>;
export type BenchInstrumentDeclarationContent = z.infer<typeof zBenchInstrumentDeclarationContent>;
export type CreateBenchInstrumentDeclarationBody = z.infer<
  typeof zCreateBenchInstrumentDeclarationBody
>;
export type UpdateBenchInstrumentDeclarationInput = z.infer<
  typeof zUpdateBenchInstrumentDeclarationInput
>;
export type BenchInstrumentDeclarationRevision = z.infer<
  typeof zBenchInstrumentDeclarationRevision
>;
export type CalibrationRigDeclaration = z.infer<typeof zCalibrationRigDeclaration>;
export type BenchInstrumentDeclarationRevisionSummary = z.infer<
  typeof zBenchInstrumentDeclarationRevisionSummary
>;
export type BenchInstrumentDeclaration = z.infer<typeof zBenchInstrumentDeclaration>;
export type BenchInstrumentDeclarationDetail = z.infer<typeof zBenchInstrumentDeclarationDetail>;
