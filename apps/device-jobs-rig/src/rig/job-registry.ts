import { EventEmitter } from "node:events";
import { z } from "zod";

import { AwsError } from "./aws-error.ts";
import { JobExecution } from "./job-execution.ts";
import { MAX_TARGETS_PER_JOB, zCreateJobRequest } from "./job.schema.ts";
import { Job } from "./job.ts";
import type { JobPace } from "./job.ts";
import { PRESIGNED_URL_PLACEHOLDER } from "./object-store.ts";
import type { ThingRegistry } from "./thing-registry.ts";

interface JobRegistryEvents {
  execution: [JobExecution];
  job: [Job];
}

/** Every job of this run. They live in memory, so a restarted rig knows none of them. */
export class JobRegistry extends EventEmitter<JobRegistryEvents> {
  private readonly jobs = new Map<string, Job>();

  constructor(
    private readonly things: ThingRegistry,
    private readonly pace: JobPace,
  ) {
    super();
  }

  create(input: unknown): Job {
    const parsed = zCreateJobRequest.safeParse(input);
    if (!parsed.success) {
      throw new AwsError("InvalidRequestException", z.prettifyError(parsed.error));
    }

    const request = parsed.data;
    const existing = this.jobs.get(request.jobId);
    if (existing !== undefined) {
      throw new AwsError("ResourceAlreadyExistsException", `Job ${request.jobId} already exists.`, {
        resourceId: request.jobId,
        resourceArn: existing.arn,
      });
    }
    if (request.targets.length > MAX_TARGETS_PER_JOB) {
      throw new AwsError(
        "LimitExceededException",
        `A job takes at most ${MAX_TARGETS_PER_JOB} targets, got ${request.targets.length}.`,
      );
    }

    if (!JobRegistry.isJson(request.document)) {
      throw new AwsError("InvalidRequestException", "The job document is not valid JSON.");
    }

    const needsPresignRole =
      request.document.search(PRESIGNED_URL_PLACEHOLDER) >= 0 && !request.presignedUrlConfig;
    if (needsPresignRole) {
      throw new AwsError(
        "InvalidRequestException",
        "The document holds a presigned link and the job names no presign role.",
      );
    }

    const missing = request.targets
      .map((thingArn) => JobExecution.thingNameOf(thingArn))
      .find((thingName) => !this.things.has(thingName));
    if (missing !== undefined) {
      throw new AwsError("ResourceNotFoundException", `Thing ${missing} cannot be found.`);
    }

    const job = new Job(request, this.pace, {
      onExecution: (execution) => this.emit("execution", execution),
      onJob: (ended) => this.emit("job", ended),
    });
    this.jobs.set(job.id, job);

    return job;
  }

  get(jobId: string): Job {
    const job = this.jobs.get(jobId);
    if (job === undefined) {
      throw new AwsError("ResourceNotFoundException", `Job ${jobId} does not exist.`);
    }
    return job;
  }

  getExecution(jobId: string, thingName: string): JobExecution {
    const execution = this.get(jobId).find(thingName);
    if (execution === undefined) {
      throw new AwsError(
        "ResourceNotFoundException",
        `Job ${jobId} has no execution on thing ${thingName}.`,
      );
    }
    return execution;
  }

  /** What a thing still has to do: what it started first, then what waited longest. */
  pendingFor(thingName: string): JobExecution[] {
    const pending = [...this.jobs.values()]
      .flatMap((job) => job.find(thingName) ?? [])
      .filter((execution) => execution.isPending)
      .sort((first, second) => first.queuedAt - second.queuedAt);

    return [
      ...pending.filter(({ status }) => status === "IN_PROGRESS"),
      ...pending.filter(({ status }) => status === "QUEUED"),
    ];
  }

  private static isJson(document: string): boolean {
    try {
      JSON.parse(document);
      return true;
    } catch {
      return false;
    }
  }

  dispose(): void {
    for (const job of this.jobs.values()) {
      job.dispose();
    }
    this.removeAllListeners();
  }
}
