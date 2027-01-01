import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { arnOf } from "../../test/rig-bench.ts";
import { JobRegistry } from "./job-registry.ts";
import type { CreateJobRequest, UpdateJobExecutionRequest } from "./job.schema.ts";
import { ThingRegistry } from "./thing-registry.ts";

const MINUTE_MS = 60_000;
const OFFER_MS = 3000;
const CANCEL_MS = 7000;

const things = (count: number) => Array.from({ length: count }, (_, index) => `unit-${index + 1}`);

const report = (status: UpdateJobExecutionRequest["status"]): UpdateJobExecutionRequest => ({
  status,
  includeJobDocument: false,
  includeJobExecutionState: false,
});

const abortOn = (thresholdPercentage: number, minNumberOfExecutedThings: number) => ({
  criteriaList: [
    {
      failureType: "FAILED" as const,
      action: "CANCEL" as const,
      thresholdPercentage,
      minNumberOfExecutedThings,
    },
  ],
});

describe("Job", () => {
  let jobs: JobRegistry;

  beforeEach(() => {
    vi.useFakeTimers();
    const registry = new ThingRegistry();
    things(12).forEach((thingName) => registry.add(thingName));
    jobs = new JobRegistry(registry, {
      minuteMs: MINUTE_MS,
      offerDelayMs: OFFER_MS,
      cancelDelayMs: CANCEL_MS,
    });
  });

  afterEach(() => {
    jobs.dispose();
    vi.useRealTimers();
  });

  const create = (count: number, settings: Partial<CreateJobRequest> = {}) =>
    jobs.create({ jobId: "job", targets: things(count).map(arnOf), document: "{}", ...settings });

  /** Long enough for the first minute's share, which AWS offers in two goes. */
  const awaitOffers = () => vi.advanceTimersByTime(2 * OFFER_MS);

  const update = (thingName: string, status: UpdateJobExecutionRequest["status"]) => {
    const execution = jobs.getExecution("job", thingName);
    execution.job.update(execution, report(status));
  };

  const statusOf = (thingName: string) => jobs.getExecution("job", thingName).status;

  it("offers the first thing after a while, the rest of its share later, and then so many a minute", () => {
    const job = create(12, { jobExecutionsRolloutConfig: { maximumPerMinute: 5 } });

    vi.advanceTimersByTime(OFFER_MS - 1);
    expect(job.all).toEqual([]);
    expect(() => jobs.getExecution("job", "unit-1")).toThrow("has no execution");

    vi.advanceTimersByTime(1);
    expect(job.all.map(({ thingName }) => thingName)).toEqual(["unit-1"]);

    vi.advanceTimersByTime(OFFER_MS);
    expect(job.all.map(({ thingName }) => thingName)).toEqual(things(5));

    vi.advanceTimersByTime(MINUTE_MS - OFFER_MS - 1);
    expect(job.count("QUEUED")).toBe(5);

    vi.advanceTimersByTime(1);
    expect(job.count("QUEUED")).toBe(10);

    vi.advanceTimersByTime(MINUTE_MS);
    expect(job.count("QUEUED")).toBe(12);
  });

  it("names only the thing it offered last, and nobody before the first and after the last", () => {
    const job = create(3, { jobExecutionsRolloutConfig: { maximumPerMinute: 2 } });
    const processingTargets = () => job.describe().jobProcessDetails.processingTargets;
    expect(processingTargets()).toBeUndefined();

    vi.advanceTimersByTime(OFFER_MS);
    expect(processingTargets()).toEqual([arnOf("unit-1")]);

    vi.advanceTimersByTime(OFFER_MS);
    expect(processingTargets()).toEqual([arnOf("unit-2")]);

    vi.advanceTimersByTime(MINUTE_MS);
    expect(processingTargets()).toBeUndefined();
  });

  it("keeps naming the last one through a minute in which it may offer no more", () => {
    const job = create(3, { jobExecutionsRolloutConfig: { maximumPerMinute: 1 } });

    awaitOffers();

    expect(job.count("QUEUED")).toBe(1);
    expect(job.describe().jobProcessDetails.processingTargets).toEqual([arnOf("unit-1")]);
  });

  it("is concurrent until everybody has an execution, again once canceled, and not once completed", () => {
    const completed = create(2);
    expect(completed.describe().isConcurrent).toBe(true);
    vi.advanceTimersByTime(OFFER_MS);
    expect(completed.describe().isConcurrent).toBe(true);
    vi.advanceTimersByTime(OFFER_MS);
    expect(completed.describe().isConcurrent).toBe(false);

    things(2).forEach((thingName) => update(thingName, "SUCCEEDED"));
    expect(completed.status).toBe("COMPLETED");
    expect(completed.describe().isConcurrent).toBeUndefined();
    expect(completed.describe().completedAt).toBe(Date.now() / 1000);

    const canceled = create(1, { jobId: "canceled" });
    awaitOffers();
    expect(canceled.describe().isConcurrent).toBe(false);
    canceled.cancel({ force: false });
    expect(canceled.describe().isConcurrent).toBe(true);
  });

  it("completes once every thing is done, and not while one is still waiting for its offer", () => {
    const job = create(2, { jobExecutionsRolloutConfig: { maximumPerMinute: 1 } });

    awaitOffers();
    update("unit-1", "SUCCEEDED");
    expect(job.status).toBe("IN_PROGRESS");

    vi.advanceTimersByTime(MINUTE_MS);
    update("unit-2", "REJECTED");
    expect(job.status).toBe("COMPLETED");
  });

  it.each([
    { failed: 5, others: 0, aborts: true },
    { failed: 2, others: 4, aborts: true },
    { failed: 2, others: 6, aborts: true },
    { failed: 2, others: 3, aborts: true },
    { failed: 4, others: 0, aborts: false },
    { failed: 2, others: 2, aborts: false },
    { failed: 1, others: 4, aborts: false },
    { failed: 1, others: 6, aborts: false },
  ])(
    "with $failed failures and then $others successes, aborts at 25 percent of 5 ended: $aborts",
    ({ failed, others, aborts }) => {
      const job = create(12, { abortConfig: abortOn(25, 5) });
      awaitOffers();
      update("unit-12", "IN_PROGRESS");

      things(others).forEach((thingName) => update(thingName, "SUCCEEDED"));
      things(others + failed)
        .slice(others)
        .forEach((thingName) => update(thingName, "FAILED"));

      expect(job.isAborted).toBe(aborts);
      expect(job.status).toBe(aborts ? "CANCELED" : "IN_PROGRESS");
    },
  );

  it("aborts on a success that makes the smallest number of ended executions, in AWS's words", () => {
    const job = create(6, { abortConfig: abortOn(25, 5) });
    awaitOffers();

    things(2).forEach((thingName) => update(thingName, "FAILED"));
    ["unit-3", "unit-4"].forEach((thingName) => update(thingName, "SUCCEEDED"));
    expect(job.status).toBe("IN_PROGRESS");

    update("unit-5", "SUCCEEDED");
    expect(job.describe()).toMatchObject({
      status: "CANCELED",
      reasonCode: "ABORT_CANCEL",
      comment:
        "Abort criteria for failure type FAILED with threshold 25.00% met. " +
        "Total completed executions: 5, total FAILED executions: 2",
      forceCanceled: false,
      completedAt: undefined,
    });
  });

  it("counts rejected, canceled and timed out executions as ended, and none of them as failed", () => {
    const job = create(8, {
      abortConfig: abortOn(25, 5),
      timeoutConfig: { inProgressTimeoutInMinutes: 1 },
    });
    awaitOffers();
    things(2).forEach((thingName) => update(thingName, "REJECTED"));
    const canceled = jobs.getExecution("job", "unit-3");
    job.cancelExecution(canceled, { force: false });
    update("unit-4", "IN_PROGRESS");
    vi.advanceTimersByTime(MINUTE_MS);
    expect(statusOf("unit-4")).toBe("TIMED_OUT");

    update("unit-5", "REJECTED");
    expect(job.status).toBe("IN_PROGRESS");

    update("unit-6", "FAILED");
    expect(job.status).toBe("IN_PROGRESS");

    update("unit-7", "FAILED");
    expect(job.describe().comment).toContain(
      "Total completed executions: 7, total FAILED executions: 2",
    );
  });

  it("leaves queued things their job for a while after an abort, and offers it to nobody else", () => {
    const job = create(12, {
      abortConfig: abortOn(25, 5),
      jobExecutionsRolloutConfig: { maximumPerMinute: 8 },
    });
    awaitOffers();
    update("unit-6", "IN_PROGRESS");
    things(5).forEach((thingName) => update(thingName, "FAILED"));
    expect(job.status).toBe("CANCELED");

    vi.advanceTimersByTime(CANCEL_MS - 1);
    expect(job.count("QUEUED")).toBe(2);
    expect(jobs.pendingFor("unit-7").map(({ job: pending }) => pending.id)).toEqual(["job"]);
    update("unit-7", "IN_PROGRESS");

    vi.advanceTimersByTime(1);
    expect(statusOf("unit-8")).toBe("CANCELED");
    expect(["unit-6", "unit-7"].map(statusOf)).toEqual(["IN_PROGRESS", "IN_PROGRESS"]);

    update("unit-6", "SUCCEEDED");
    update("unit-7", "FAILED");
    vi.advanceTimersByTime(2 * MINUTE_MS);
    expect(job.all).toHaveLength(8);
    expect(job.status).toBe("CANCELED");
    expect(job.describe().jobProcessDetails).toMatchObject({
      numberOfSucceededThings: 1,
      numberOfFailedThings: 6,
      numberOfCanceledThings: 1,
    });
  });

  it("lets a queued thing start, finish or be canceled alone after its job was canceled", () => {
    const job = create(4);
    awaitOffers();
    job.cancel({ force: false, comment: "Stopped" });

    update("unit-1", "IN_PROGRESS");
    update("unit-1", "SUCCEEDED");
    update("unit-2", "SUCCEEDED");
    job.cancelExecution(jobs.getExecution("job", "unit-3"), { force: false });
    expect(statusOf("unit-4")).toBe("QUEUED");

    vi.advanceTimersByTime(CANCEL_MS);
    expect(things(4).map(statusOf)).toEqual(["SUCCEEDED", "SUCCEEDED", "CANCELED", "CANCELED"]);
    expect(() => update("unit-4", "IN_PROGRESS")).toThrow("is CANCELED and cannot become");
    expect(job.describe()).toMatchObject({ status: "CANCELED", completedAt: undefined });
  });

  it("offers nobody a job that was canceled before its first offer", () => {
    const job = create(2);
    job.cancel({ force: false });

    vi.advanceTimersByTime(MINUTE_MS);

    expect(job.all).toEqual([]);
  });

  it("dates the start of a thing that reports only its end by that report, unless it rejected", () => {
    create(3);
    awaitOffers();
    const now = Math.floor(Date.now() / 1000);

    update("unit-1", "SUCCEEDED");
    update("unit-2", "FAILED");
    update("unit-3", "REJECTED");

    expect(jobs.getExecution("job", "unit-1").summarize()).toHaveProperty("startedAt", now);
    expect(jobs.getExecution("job", "unit-2").summarize()).toHaveProperty("startedAt", now);
    expect(jobs.getExecution("job", "unit-3").summarize()).not.toHaveProperty("startedAt");
  });

  it("times a thing out from its first start, however often it reports the start again", () => {
    create(2, { timeoutConfig: { inProgressTimeoutInMinutes: 3 } });
    awaitOffers();
    update("unit-1", "IN_PROGRESS");

    vi.advanceTimersByTime(2 * MINUTE_MS);
    update("unit-1", "IN_PROGRESS");
    expect(jobs.getExecution("job", "unit-1").describe()).toMatchObject({
      approximateSecondsBeforeTimedOut: 60,
    });

    vi.advanceTimersByTime(MINUTE_MS);
    expect(statusOf("unit-1")).toBe("TIMED_OUT");
    expect(statusOf("unit-2")).toBe("QUEUED");
  });

  it("takes no report on a finished execution", () => {
    create(1);
    awaitOffers();
    update("unit-1", "SUCCEEDED");

    expect(() => update("unit-1", "IN_PROGRESS")).toThrow("is SUCCEEDED and cannot become");
  });

  it("hands a thing what it started first, then what waited longest", () => {
    const targets = [arnOf("unit-1")];
    for (const jobId of ["first", "second", "third"]) {
      jobs.create({ jobId, targets, document: "{}" });
      vi.advanceTimersByTime(1000);
    }
    awaitOffers();
    const third = jobs.getExecution("third", "unit-1");
    third.job.update(third, report("IN_PROGRESS"));

    expect(jobs.pendingFor("unit-1").map(({ job }) => job.id)).toEqual([
      "third",
      "first",
      "second",
    ]);
  });
});
