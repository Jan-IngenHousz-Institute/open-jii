import { z } from "zod";

import { AwsError } from "./aws-error.ts";
import { DeviceError } from "./device-error.ts";
import type { JobExecution } from "./job-execution.ts";
import type { JobRegistry } from "./job-registry.ts";
import { zJobsRequest, zUpdateJobExecutionRequest } from "./job.schema.ts";
import type { JobExecutionStatus } from "./job.schema.ts";
import type { ObjectStore } from "./object-store.ts";

const NEXT = "$next";
const DEFAULT_LINK_SECONDS = 3600;
const zClientToken = z.object({ clientToken: z.string() });

const epochSeconds = () => Math.floor(Date.now() / 1000);

/** What the AWS IoT Jobs device API answers a thing, without the transport it arrives over. */
export class DeviceJobsService {
  constructor(
    private readonly jobs: JobRegistry,
    private readonly objects: ObjectStore,
  ) {}

  /** `request` is what follows `$aws/things/<thing>/jobs/`, for example `$next/get`. */
  answer(thingName: string, request: string, payload: Buffer): object {
    const segments: (string | undefined)[] = request.split("/");
    const [first = "", action] = segments;
    const input = DeviceJobsService.parseJson(payload);

    if (action === "update") {
      return this.update(thingName, first, input);
    }

    const options = DeviceJobsService.parse(zJobsRequest, input);
    if (action === "get") {
      const execution =
        first === NEXT ? this.jobs.pendingFor(thingName).at(0) : this.find(thingName, first);
      return {
        clientToken: options.clientToken,
        ...this.envelope(execution, options.includeJobDocument),
      };
    }
    if (first === "get" && action === undefined) {
      return { clientToken: options.clientToken, ...this.listPending(thingName) };
    }
    if (first === "start-next" && action === undefined) {
      return {
        clientToken: options.clientToken,
        ...this.startNext(thingName, options.statusDetails),
      };
    }

    throw new DeviceError("InvalidTopic", `The Jobs API has no request ${request}.`);
  }

  /** The body on the `/rejected` topic of a request. */
  refuse({ code, message, executionState }: DeviceError, payload: Buffer): object {
    return {
      clientToken: DeviceJobsService.clientTokenOf(payload),
      timestamp: epochSeconds(),
      code,
      message,
      executionState,
    };
  }

  /** The body of `notify-next`: the next execution with its document, or none. */
  next(thingName: string): object {
    return this.envelope(this.jobs.pendingFor(thingName).at(0), true);
  }

  /** The body of `notify`. */
  pending(thingName: string): object {
    return {
      timestamp: epochSeconds(),
      jobs: {
        IN_PROGRESS: this.pendingWith("IN_PROGRESS", thingName),
        QUEUED: this.pendingWith("QUEUED", thingName),
      },
    };
  }

  private update(thingName: string, jobId: string, input: unknown): object {
    const request = DeviceJobsService.parse(zUpdateJobExecutionRequest, input);
    const execution = this.find(thingName, jobId);
    execution.job.update(execution, request);

    return {
      clientToken: request.clientToken,
      timestamp: epochSeconds(),
      ...(request.includeJobExecutionState ? { executionState: execution.state } : {}),
      ...(request.includeJobDocument ? { jobDocument: this.documentFor(execution) } : {}),
    };
  }

  private startNext(thingName: string, statusDetails?: Record<string, string>): object {
    const execution = this.jobs.pendingFor(thingName).at(0);

    if (execution?.status === "QUEUED") {
      execution.job.update(execution, {
        status: "IN_PROGRESS",
        statusDetails,
        includeJobDocument: false,
        includeJobExecutionState: false,
      });
    }
    return this.envelope(execution, true);
  }

  private listPending(thingName: string): object {
    return {
      timestamp: epochSeconds(),
      inProgressJobs: this.pendingWith("IN_PROGRESS", thingName),
      queuedJobs: this.pendingWith("QUEUED", thingName),
    };
  }

  private pendingWith(status: JobExecutionStatus, thingName: string): object[] {
    return this.jobs
      .pendingFor(thingName)
      .filter((execution) => execution.status === status)
      .map((execution) => execution.toDeviceSummary());
  }

  private envelope(execution: JobExecution | undefined, withDocument: boolean): object {
    if (execution === undefined) {
      return { timestamp: epochSeconds() };
    }

    return {
      timestamp: epochSeconds(),
      execution: {
        ...execution.toDeviceSummary(),
        thingName: execution.thingName,
        status: execution.status,
        statusDetails: execution.statusDetails,
        ...(withDocument ? { jobDocument: this.documentFor(execution) } : {}),
      },
    };
  }

  /** AWS signs the links anew for every device that asks. */
  private documentFor({ job }: JobExecution): unknown {
    const { document, presignedUrlConfig } = job.request;
    const seconds = presignedUrlConfig?.expiresInSec ?? DEFAULT_LINK_SECONDS;

    return JSON.parse(this.objects.resolve(document, seconds));
  }

  private find(thingName: string, jobId: string): JobExecution {
    try {
      return this.jobs.getExecution(jobId, thingName);
    } catch (error) {
      if (error instanceof AwsError) {
        throw new DeviceError("ResourceNotFound", error.message);
      }
      throw error;
    }
  }

  private static parse<Output>(schema: z.ZodType<Output>, input: unknown): Output {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new DeviceError("InvalidRequest", z.prettifyError(parsed.error));
    }
    return parsed.data;
  }

  /** A request can be wrong in every other way and still say who asked. */
  private static clientTokenOf(payload: Buffer): string | undefined {
    try {
      return zClientToken.parse(DeviceJobsService.parseJson(payload)).clientToken;
    } catch {
      return undefined;
    }
  }

  private static parseJson(payload: Buffer): unknown {
    try {
      return payload.length === 0 ? {} : JSON.parse(payload.toString("utf8"));
    } catch {
      throw new DeviceError("InvalidJson", "The payload is not JSON.");
    }
  }
}
