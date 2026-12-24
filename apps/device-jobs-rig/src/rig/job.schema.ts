import { z } from "zod";

export const MAX_TARGETS_PER_JOB = 100;

/** AWS takes no control characters, line breaks included, and no empty text. */
const zPlainText = z
  .string()
  .regex(/^[^\p{C}]+$/u, "text must not be empty or hold control characters or line breaks");

const zStatusDetails = z
  .record(z.string().regex(/^[a-zA-Z0-9:_-]{1,128}$/), zPlainText.max(1024))
  .refine((details) => Object.keys(details).length <= 10, "at most 10 status details");

const zJobId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);

const zThingArn = z
  .string()
  .regex(
    /^arn:aws[a-z-]*:iot:[^:]*:[^:]*:thing\/.+$/,
    "the rig takes things as targets, no groups",
  );

/**
 * The part of CreateJob the platform uses. Strict, so a setting the rig does not act on is refused
 * and not silently dropped.
 */
export const zCreateJobRequest = z.strictObject({
  jobId: zJobId,
  targets: z.array(zThingArn).min(1),
  document: z.string().max(32_768),
  description: zPlainText.max(2028).optional(),
  targetSelection: z.literal("SNAPSHOT").default("SNAPSHOT"),
  presignedUrlConfig: z
    .strictObject({
      roleArn: z.string().min(20).max(2048),
      expiresInSec: z.int().min(60).max(3600).default(3600),
    })
    .optional(),
  jobExecutionsRolloutConfig: z
    .strictObject({ maximumPerMinute: z.int().min(1).max(1000).optional() })
    .optional(),
  abortConfig: z
    .strictObject({
      criteriaList: z
        .array(
          z.strictObject({
            failureType: z.enum(["FAILED", "REJECTED", "TIMED_OUT", "ALL"]),
            action: z.literal("CANCEL"),
            thresholdPercentage: z.number().max(100).multipleOf(0.01, "at most two decimals"),
            minNumberOfExecutedThings: z.int().min(1),
          }),
        )
        .min(1),
    })
    .optional(),
  timeoutConfig: z
    .strictObject({ inProgressTimeoutInMinutes: z.int().min(1).max(10_080).optional() })
    .optional(),
  tags: z.array(z.strictObject({ Key: z.string(), Value: z.string().optional() })).optional(),
});

export type CreateJobRequest = z.infer<typeof zCreateJobRequest>;
export type AbortCriteria = NonNullable<CreateJobRequest["abortConfig"]>["criteriaList"][number];

export const zJobExecutionStatus = z.enum([
  "QUEUED",
  "IN_PROGRESS",
  "SUCCEEDED",
  "FAILED",
  "TIMED_OUT",
  "REJECTED",
  "REMOVED",
  "CANCELED",
]);

export type JobExecutionStatus = z.infer<typeof zJobExecutionStatus>;

export const zCancelJobRequest = z.strictObject({
  reasonCode: z
    .string()
    .max(128)
    .regex(/^[\p{Lu}\p{Nd}_]+$/u)
    .optional(),
  comment: zPlainText.max(2028).optional(),
  force: z.boolean().default(false),
});

export type CancelJobRequest = z.infer<typeof zCancelJobRequest>;

export const zCancelJobExecutionRequest = z.strictObject({
  expectedVersion: z.int().optional(),
  statusDetails: zStatusDetails.optional(),
  force: z.boolean().default(false),
});

export type CancelJobExecutionRequest = z.infer<typeof zCancelJobExecutionRequest>;

export const zListJobExecutionsQuery = z.strictObject({
  status: zJobExecutionStatus.optional(),
  maxResults: z.coerce.number().int().min(1).max(250).default(100),
  nextToken: z.string().regex(/^\d+$/).optional(),
});

export type ListJobExecutionsQuery = z.infer<typeof zListJobExecutionsQuery>;

const zNoStepTimeout = z.undefined("the rig runs no step timeout, so leave it out").optional();

/** What a device may send to `jobs/<jobId>/update`. */
export const zUpdateJobExecutionRequest = z.object({
  status: z.enum(["IN_PROGRESS", "SUCCEEDED", "FAILED", "REJECTED"]),
  statusDetails: zStatusDetails.optional(),
  stepTimeoutInMinutes: zNoStepTimeout,
  expectedVersion: z.coerce.number().int().optional(),
  executionNumber: z.int().optional(),
  includeJobExecutionState: z.boolean().default(false),
  includeJobDocument: z.boolean().default(false),
  clientToken: z.string().optional(),
});

export type UpdateJobExecutionRequest = z.infer<typeof zUpdateJobExecutionRequest>;

/** What a device may send to `jobs/<jobId>/get`, `jobs/get` and `jobs/start-next`. */
export const zJobsRequest = z.object({
  clientToken: z.string().optional(),
  includeJobDocument: z.boolean().default(true),
  statusDetails: zStatusDetails.optional(),
  stepTimeoutInMinutes: zNoStepTimeout,
});
