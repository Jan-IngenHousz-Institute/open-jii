import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

import { AwsError } from "./aws-error.ts";
import type { JobRegistry } from "./job-registry.ts";
import {
  zCancelJobExecutionRequest,
  zCancelJobRequest,
  zListJobExecutionsQuery,
} from "./job.schema.ts";
import { RequestBody } from "./request-body.ts";
import type { Throttle } from "./throttle.ts";

/** The job calls of the AWS IoT control plane that a rollout makes, in the SDK's own wire format. */
export class JobsApi {
  constructor(
    private readonly jobs: JobRegistry,
    private readonly throttle: Throttle,
  ) {}

  async handle(request: IncomingMessage, url: URL, response: ServerResponse): Promise<void> {
    try {
      const { bytes } = await RequestBody.read(request);
      this.throttle.check();

      const result = this.answer(request.method ?? "", url, bytes);
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(result));
    } catch (error) {
      if (!(error instanceof AwsError)) {
        throw error;
      }

      response
        .writeHead(error.httpStatus, {
          "content-type": "application/json",
          "x-amzn-errortype": error.code,
        })
        .end(JSON.stringify({ message: error.message, ...error.details }));
    }
  }

  private answer(method: string, url: URL, bytes: Buffer): object {
    const segments: (string | undefined)[] = url.pathname
      .slice(1)
      .split("/")
      .map(decodeURIComponent);
    const [collection, name = "", child, jobId = "", action] = segments;
    const query: Partial<Record<string, string>> = Object.fromEntries(url.searchParams);
    const input = () => ({ ...JobsApi.parseJson(bytes), ...JobsApi.forceOf(query) });

    if (collection === "jobs" && child === undefined) {
      return method === "PUT" ? this.create(name, input()) : this.describe(name);
    }
    if (collection === "jobs" && child === "cancel") {
      return this.cancel(name, input());
    }
    if (collection === "jobs" && child === "things") {
      return this.listExecutions(name, query);
    }
    if (collection === "jobs" && child === "job-document") {
      return { document: this.jobs.get(name).request.document };
    }
    if (collection === "things" && child === "jobs" && action === "cancel") {
      return this.cancelExecution(jobId, name, input());
    }
    if (collection === "things" && child === "jobs" && action === undefined) {
      return { execution: this.jobs.getExecution(jobId, name).describe() };
    }

    throw new AwsError(
      "InvalidRequestException",
      `The rig does not answer ${method} ${url.pathname}.`,
    );
  }

  private create(jobId: string, input: object): object {
    const job = this.jobs.create({ ...input, jobId });
    return { jobArn: job.arn, jobId: job.id, description: job.request.description };
  }

  private describe(jobId: string): object {
    return { job: this.jobs.get(jobId).describe() };
  }

  private cancel(jobId: string, input: object): object {
    const job = this.jobs.get(jobId);
    job.cancel(JobsApi.parse(zCancelJobRequest, input));

    return { jobArn: job.arn, jobId: job.id, description: job.request.description };
  }

  private cancelExecution(jobId: string, thingName: string, input: object): object {
    const execution = this.jobs.getExecution(jobId, thingName);
    execution.job.cancelExecution(execution, JobsApi.parse(zCancelJobExecutionRequest, input));

    return {};
  }

  private listExecutions(jobId: string, input: object): object {
    const { status, maxResults, nextToken } = JobsApi.parse(zListJobExecutionsQuery, input);
    const matching = this.jobs
      .get(jobId)
      .all.filter((execution) => status === undefined || execution.status === status);
    const start = Number(nextToken ?? 0);
    const end = start + maxResults;

    return {
      executionSummaries: matching.slice(start, end).map((execution) => ({
        thingArn: execution.thingArn,
        jobExecutionSummary: execution.summarize(),
      })),
      nextToken: end < matching.length ? String(end) : undefined,
    };
  }

  private static parse<Output>(schema: z.ZodType<Output>, input: unknown): Output {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new AwsError("InvalidRequestException", z.prettifyError(parsed.error));
    }
    return parsed.data;
  }

  private static parseJson(bytes: Buffer): object {
    if (bytes.length === 0) {
      return {};
    }

    try {
      const parsed: unknown = JSON.parse(bytes.toString("utf8"));
      return z.record(z.string(), z.unknown()).parse(parsed);
    } catch {
      throw new AwsError("InvalidRequestException", "The request body is not a JSON object.");
    }
  }

  private static forceOf(query: Partial<Record<string, string>>): { force?: boolean } {
    return query.force === undefined ? {} : { force: query.force === "true" };
  }
}
