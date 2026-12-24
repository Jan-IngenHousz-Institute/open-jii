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

interface JobCall {
  readonly query: Partial<Record<string, string>>;
  readonly input: () => object;
}

interface Route {
  readonly method: string;
  readonly path: RegExp;
  readonly answer: (call: JobCall, first: string, second: string) => object;
}

/** The job calls of the AWS IoT control plane that a rollout makes, in the SDK's own wire format. */
export class JobsApi {
  private readonly routes: Route[] = [
    {
      method: "PUT",
      path: /^\/jobs\/([^/]+)$/,
      answer: ({ input }, jobId) => this.create(jobId, input()),
    },
    {
      method: "GET",
      path: /^\/jobs\/([^/]+)$/,
      answer: (_call, jobId) => ({ job: this.jobs.get(jobId).describe() }),
    },
    {
      method: "GET",
      path: /^\/jobs\/([^/]+)\/job-document$/,
      answer: (_call, jobId) => ({ document: this.jobs.get(jobId).request.document }),
    },
    {
      method: "GET",
      path: /^\/jobs\/([^/]+)\/things$/,
      answer: ({ query }, jobId) => this.listExecutions(jobId, query),
    },
    {
      method: "PUT",
      path: /^\/jobs\/([^/]+)\/cancel$/,
      answer: ({ input }, jobId) => this.cancel(jobId, input()),
    },
    {
      method: "GET",
      path: /^\/things\/([^/]+)\/jobs\/([^/]+)$/,
      answer: (_call, thingName, jobId) => ({
        execution: this.jobs.getExecution(jobId, thingName).describe(),
      }),
    },
    {
      method: "PUT",
      path: /^\/things\/([^/]+)\/jobs\/([^/]+)\/cancel$/,
      answer: ({ input }, thingName, jobId) => this.cancelExecution(jobId, thingName, input()),
    },
  ];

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
    const query: Partial<Record<string, string>> = Object.fromEntries(url.searchParams);
    const input = () => ({ ...JobsApi.parseJson(bytes), ...JobsApi.forceOf(query) });

    for (const route of this.routes) {
      const match = route.method === method ? route.path.exec(url.pathname) : null;
      if (match !== null) {
        const [first = "", second = ""] = match.slice(1).map(decodeURIComponent);
        return route.answer({ query, input }, first, second);
      }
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
