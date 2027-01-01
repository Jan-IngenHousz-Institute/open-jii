import {
  CancelJobCommand,
  CancelJobExecutionCommand,
  DeleteJobCommand,
  DescribeJobCommand,
  InvalidRequestException,
  InvalidStateTransitionException,
  IoTClient,
  LimitExceededException,
  ListJobExecutionsForThingCommand,
  ListJobsCommand,
  ResourceAlreadyExistsException,
  ResourceNotFoundException,
  ThrottlingException,
  UpdateJobCommand,
} from "@aws-sdk/client-iot";
import type { AbortConfig } from "@aws-sdk/client-iot";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { RigBench, arnOf } from "../../test/rig-bench.ts";

const things = (count: number) => Array.from({ length: count }, (_, index) => `unit-${index + 1}`);

const abortAt = (thresholdPercentage: number): AbortConfig => ({
  criteriaList: [
    { failureType: "FAILED", action: "CANCEL", thresholdPercentage, minNumberOfExecutedThings: 5 },
  ],
});

describe("the job calls of the AWS SDK against the rig", () => {
  let bench: RigBench;

  beforeAll(async () => {
    bench = await RigBench.start();
    bench.addThings(...things(101), "ambyte_28:37:2F:FF:E7:04");
  });

  afterAll(() => bench.stop());

  const createOffered = async (jobId: string, thingNames: string[]) => {
    await bench.createJob(jobId, thingNames);
    await vi.waitFor(async () => {
      const { executionSummaries } = await bench.listExecutions(jobId);
      expect(executionSummaries).toHaveLength(thingNames.length);
    });
  };

  it("creates a job and describes it back with its settings and its dates", async () => {
    const created = await bench.createJob(
      "describe",
      ["ambyte_28:37:2F:FF:E7:04"],
      {},
      {
        description: "A rollout",
        jobExecutionsRolloutConfig: { maximumPerMinute: 5 },
        timeoutConfig: { inProgressTimeoutInMinutes: 60 },
      },
    );
    expect(created).toMatchObject({
      jobId: "describe",
      jobArn: "arn:aws:iot:eu-central-1:000000000000:job/describe",
    });

    const job = await bench.describeJob("describe");
    expect(job).toMatchObject({
      status: "IN_PROGRESS",
      description: "A rollout",
      targets: [arnOf("ambyte_28:37:2F:FF:E7:04")],
      jobExecutionsRolloutConfig: { maximumPerMinute: 5 },
      timeoutConfig: { inProgressTimeoutInMinutes: 60 },
    });
    expect(Math.abs(Date.now() - Number(job?.createdAt))).toBeLessThan(5000);

    const execution = await vi.waitFor(() =>
      bench.describeExecution("describe", "ambyte_28:37:2F:FF:E7:04"),
    );
    expect(execution).toMatchObject({ status: "QUEUED", executionNumber: 1 });
    expect(execution?.queuedAt).toBeInstanceOf(Date);
  });

  it("gives the document back as it was stored, with its placeholder", async () => {
    const document = await bench.publish(Buffer.from("image"), "v1.3.0");
    await bench.createJob("stored-document", ["unit-1"], document);

    expect(await bench.getDocument("stored-document")).toBe(JSON.stringify(document));
    expect(document.url).toContain("${aws:iot:s3-presigned-url:");

    await expect(bench.getDocument("unknown")).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it("takes localhost as its address", async () => {
    await bench.createJob("localhost", ["unit-1"]);
    const iot = new IoTClient({
      endpoint: bench.rig.httpUrl.replace("127.0.0.1", "localhost"),
      region: "eu-central-1",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    });

    const { job } = await iot.send(new DescribeJobCommand({ jobId: "localhost" }));
    iot.destroy();
    expect(job?.jobId).toBe("localhost");
  });

  it("answers a job id used twice with a 409 that names the job", async () => {
    await bench.createJob("twice", ["unit-1"]);

    const refusal = await bench.createJob("twice", ["unit-1"]).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ResourceAlreadyExistsException);
    expect(refusal).toMatchObject({
      $metadata: { httpStatusCode: 409 },
      resourceId: "twice",
      resourceArn: "arn:aws:iot:eu-central-1:000000000000:job/twice",
    });
  });

  it("takes a hundred targets and refuses one more", async () => {
    await bench.createJob("hundred", things(100));

    await expect(bench.createJob("hundred-one", things(101))).rejects.toBeInstanceOf(
      LimitExceededException,
    );
  });

  it("takes a document of 32,768 characters and refuses one more", async () => {
    const wrapping = JSON.stringify({ filler: "" }).length;
    const filler = "x".repeat(32_768 - wrapping);
    await bench.createJob("long", ["unit-1"], { filler });

    await expect(
      bench.createJob("too-long", ["unit-1"], { filler: `${filler}x` }),
    ).rejects.toBeInstanceOf(InvalidRequestException);
  });

  it.each([
    ["a job id with a dot", "v1.3.0", {}],
    [
      "a presigned link that lives too long",
      "link",
      {
        presignedUrlConfig: {
          roleArn: "arn:aws:iam::000000000000:role/presign",
          expiresInSec: 3601,
        },
      },
    ],
    ["a document that is not JSON", "document", { document: "{" }],
    [
      "a setting the rig does not act on",
      "schedule",
      {
        schedulingConfig: { startTime: "2027-01-01 09:00" },
      },
    ],
    ["a description with a line break", "description", { description: "A\nrollout" }],
    ["an abort threshold with three decimals", "threshold", { abortConfig: abortAt(10.999) }],
  ])("refuses %s", async (_name, jobId, settings) => {
    await expect(bench.createJob(jobId, ["unit-1"], {}, settings)).rejects.toBeInstanceOf(
      InvalidRequestException,
    );
  });

  it("takes an abort threshold with two decimals", async () => {
    await bench.createJob("two-decimals", ["unit-1"], {}, { abortConfig: abortAt(10.99) });

    expect(await bench.describeJob("two-decimals")).toMatchObject({ abortConfig: abortAt(10.99) });
  });

  it("refuses a comment with a line break and leaves the job running", async () => {
    await bench.createJob("comment", ["unit-1"]);
    const cancel = new CancelJobCommand({ jobId: "comment", comment: "wrong image\nstop" });

    await expect(bench.iot.send(cancel)).rejects.toBeInstanceOf(InvalidRequestException);
    expect(await bench.describeJob("comment")).toMatchObject({ status: "IN_PROGRESS" });
  });

  it("refuses status details past AWS's limits, and takes them at the limits", async () => {
    await createOffered("details", ["unit-1"]);
    const cancelWith = (statusDetails: Record<string, string>) =>
      bench.iot.send(
        new CancelJobExecutionCommand({ jobId: "details", thingName: "unit-1", statusDetails }),
      );
    const pairs = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`key-${index}`, "value"]));

    for (const details of [
      pairs(11),
      { reason: "" },
      { reason: "x".repeat(1025) },
      { reason: "two\nlines" },
      { "a key": "value" },
      { ["k".repeat(129)]: "value" },
    ]) {
      await expect(cancelWith(details)).rejects.toBeInstanceOf(InvalidRequestException);
    }

    await cancelWith({ ...pairs(9), ["k".repeat(128)]: "x".repeat(1024) });
    expect(await bench.describeExecution("details", "unit-1")).toMatchObject({
      status: "CANCELED",
    });
  });

  it.each([
    ["DeleteJob", (iot: IoTClient) => iot.send(new DeleteJobCommand({ jobId: "kept" }))],
    [
      "UpdateJob",
      (iot: IoTClient) => iot.send(new UpdateJobCommand({ jobId: "kept", description: "New" })),
    ],
    ["ListJobs", (iot: IoTClient) => iot.send(new ListJobsCommand({}))],
    [
      "ListJobExecutionsForThing",
      (iot: IoTClient) => iot.send(new ListJobExecutionsForThingCommand({ thingName: "unit-1" })),
    ],
  ])("refuses %s, a call it does not answer", async (_name, call) => {
    const refusal = await call(bench.iot).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(InvalidRequestException);
    expect(String(refusal)).toContain("The rig does not answer");
  });

  it("refuses a presigned link in a document when the job names no role", async () => {
    const url = "${aws:iot:s3-presigned-url:https://s3.eu-central-1.amazonaws.com/bucket/key}";

    await expect(
      bench.createJob("no-role", ["unit-1"], { url }, { presignedUrlConfig: undefined }),
    ).rejects.toBeInstanceOf(InvalidRequestException);
  });

  it("answers a job, and an execution, it does not know with not found", async () => {
    await createOffered("known", ["unit-1"]);

    await expect(bench.describeJob("unknown")).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(bench.describeExecution("known", "unit-2")).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });

  it("creates no job for anybody when one of its targets is no thing", async () => {
    const refusal = await bench
      .createJob("missing", ["unit-1", "never-made"])
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ResourceNotFoundException);
    expect(refusal).toMatchObject({
      message: "Thing never-made cannot be found.",
      $metadata: { httpStatusCode: 404 },
    });
    await expect(bench.describeJob("missing")).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it("keeps the queued execution of a deleted thing, which can still be canceled", async () => {
    const thing = new URL("/rig/things/ambyte_28%3A37%3A2F%3AFF%3AE7%3A05", bench.rig.httpUrl);
    bench.addThings("ambyte_28:37:2F:FF:E7:05");
    await createOffered("deleted", ["ambyte_28:37:2F:FF:E7:05"]);

    expect((await fetch(thing, { method: "GET" })).status).toBe(405);
    expect((await fetch(thing, { method: "DELETE" })).status).toBe(200);
    expect((await fetch(thing, { method: "DELETE" })).status).toBe(404);

    expect(await bench.describeJob("deleted")).toMatchObject({ status: "IN_PROGRESS" });
    expect(await bench.describeExecution("deleted", "ambyte_28:37:2F:FF:E7:05")).toMatchObject({
      status: "QUEUED",
    });
    await expect(
      bench.createJob("after-delete", ["unit-1", "ambyte_28:37:2F:FF:E7:05"]),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);

    await bench.cancelExecution("deleted", "ambyte_28:37:2F:FF:E7:05");
    expect(await bench.describeExecution("deleted", "ambyte_28:37:2F:FF:E7:05")).toMatchObject({
      status: "CANCELED",
    });
    expect(await bench.describeJob("deleted")).toMatchObject({ status: "COMPLETED" });
  });

  it("lists executions in pages and by status", async () => {
    await createOffered("pages", things(5));
    await bench.cancelExecution("pages", "unit-2");

    const first = await bench.listExecutions("pages", { maxResults: 3 });
    const second = await bench.listExecutions("pages", {
      maxResults: 3,
      nextToken: first.nextToken,
    });
    expect(first.executionSummaries).toHaveLength(3);
    expect(second.executionSummaries?.map(({ thingArn }) => thingArn)).toEqual(
      ["unit-4", "unit-5"].map(arnOf),
    );
    expect(second.nextToken).toBeUndefined();

    const canceled = await bench.listExecutions("pages", { status: "CANCELED" });
    expect(canceled.executionSummaries).toMatchObject([
      { thingArn: arnOf("unit-2"), jobExecutionSummary: { status: "CANCELED" } },
    ]);
  });

  it("cancels a job once, with the reason it was given", async () => {
    await createOffered("cancel", things(2));

    await bench.cancelJob("cancel");
    expect(await bench.describeJob("cancel")).toMatchObject({
      status: "CANCELED",
      reasonCode: "USER_INITIATED",
      comment: "Stopped",
      isConcurrent: true,
    });
    await vi.waitFor(async () =>
      expect(await bench.describeJob("cancel")).toMatchObject({
        jobProcessDetails: { numberOfCanceledThings: 2, numberOfQueuedThings: 0 },
      }),
    );
    expect(await bench.describeJob("cancel")).not.toHaveProperty("completedAt");

    await expect(bench.cancelJob("cancel")).rejects.toBeInstanceOf(InvalidRequestException);
  });

  it("cancels an execution that started only by force", async () => {
    await createOffered("started", ["unit-1"]);
    const execution = bench.rig.jobs.getExecution("started", "unit-1");
    execution.job.update(execution, {
      status: "IN_PROGRESS",
      includeJobDocument: false,
      includeJobExecutionState: false,
    });

    await expect(bench.cancelExecution("started", "unit-1")).rejects.toBeInstanceOf(
      InvalidStateTransitionException,
    );

    await bench.cancelExecution("started", "unit-1", true);
    expect(await bench.describeExecution("started", "unit-1")).toMatchObject({
      status: "CANCELED",
      forceCanceled: true,
    });

    await expect(bench.cancelExecution("started", "unit-1")).rejects.toBeInstanceOf(
      InvalidStateTransitionException,
    );
  });

  it("throttles every job call until the SDK gives up, and answers again afterwards", async () => {
    await bench.createJob("throttled", ["unit-1"]);
    const throttle = new URL("/rig/throttle?seconds=30", bench.rig.httpUrl);
    expect((await fetch(throttle, { method: "PUT" })).status).toBe(200);

    const refusal = await bench.describeJob("throttled").catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ThrottlingException);
    expect(refusal).toMatchObject({
      message: "Rate exceeded",
      $metadata: { attempts: 3, httpStatusCode: 400 },
    });

    await fetch(throttle, { method: "DELETE" });
    expect(await bench.describeJob("throttled")).toMatchObject({ jobId: "throttled" });
  });

  it("refuses to throttle for less time than the SDK's own retries take", async () => {
    const short = new URL("/rig/throttle?seconds=5", bench.rig.httpUrl);

    expect((await fetch(short, { method: "PUT" })).status).toBe(400);
  });

  it("answers no call that carries no AWS signature", async () => {
    expect((await fetch(new URL("/jobs/describe", bench.rig.httpUrl))).status).toBe(403);
  });
});
