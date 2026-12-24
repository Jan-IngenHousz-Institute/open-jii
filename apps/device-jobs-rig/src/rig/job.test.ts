import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { arnOf } from "../../test/rig-bench.ts";
import { JobRegistry } from "./job-registry.ts";
import type { CreateJobRequest, UpdateJobExecutionRequest } from "./job.schema.ts";

const MINUTE_MS = 60_000;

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
    jobs = new JobRegistry(MINUTE_MS);
  });

  afterEach(() => {
    jobs.dispose();
    vi.useRealTimers();
  });

  const create = (count: number, settings: Partial<CreateJobRequest> = {}) =>
    jobs.create({ jobId: "job", targets: things(count).map(arnOf), document: "{}", ...settings });

  const update = (thingName: string, status: UpdateJobExecutionRequest["status"]) => {
    const execution = jobs.getExecution("job", thingName);
    execution.job.update(execution, report(status));
  };

  const statusOf = (thingName: string) => jobs.getExecution("job", thingName).status;

  it("offers itself to so many things a minute and names the ones still waiting", () => {
    const job = create(5, { jobExecutionsRolloutConfig: { maximumPerMinute: 2 } });
    expect(job.describe().jobProcessDetails.processingTargets).toHaveLength(5);

    vi.advanceTimersByTime(0);
    expect(job.count("QUEUED")).toBe(2);
    expect(job.describe().jobProcessDetails.processingTargets).toEqual(
      ["unit-3", "unit-4", "unit-5"].map(arnOf),
    );

    vi.advanceTimersByTime(MINUTE_MS);
    expect(job.count("QUEUED")).toBe(4);

    vi.advanceTimersByTime(MINUTE_MS);
    expect(job.count("QUEUED")).toBe(5);
    expect(job.describe().jobProcessDetails.processingTargets).toBeUndefined();
  });

  it("completes once every thing is done, and not while one is still waiting for its offer", () => {
    const job = create(2, { jobExecutionsRolloutConfig: { maximumPerMinute: 1 } });

    vi.advanceTimersByTime(0);
    update("unit-1", "SUCCEEDED");
    expect(job.status).toBe("IN_PROGRESS");

    vi.advanceTimersByTime(MINUTE_MS);
    update("unit-2", "REJECTED");
    expect(job.status).toBe("COMPLETED");
  });

  it("aborts at its threshold, cancels what is queued and lets a running thing finish", () => {
    const job = create(10, {
      abortConfig: abortOn(20, 5),
      jobExecutionsRolloutConfig: { maximumPerMinute: 8 },
    });
    vi.advanceTimersByTime(0);
    update("unit-3", "IN_PROGRESS");

    update("unit-1", "FAILED");
    expect(job.status).toBe("IN_PROGRESS");

    update("unit-2", "FAILED");
    expect(job.status).toBe("CANCELED");
    expect(job.isAborted).toBe(true);
    expect(job.count("CANCELED")).toBe(5);
    expect(statusOf("unit-3")).toBe("IN_PROGRESS");

    update("unit-3", "SUCCEEDED");
    vi.advanceTimersByTime(MINUTE_MS);
    expect(job.all).toHaveLength(8);
    expect(job.describe().jobProcessDetails).toMatchObject({
      numberOfSucceededThings: 1,
      numberOfFailedThings: 2,
      numberOfCanceledThings: 5,
    });
  });

  it("does not abort before it was offered to the smallest number of things", () => {
    const job = create(4, { abortConfig: abortOn(20, 5) });
    vi.advanceTimersByTime(0);

    update("unit-1", "FAILED");
    update("unit-2", "FAILED");

    expect(job.status).toBe("IN_PROGRESS");
  });

  it("counts a rejection toward no abort rule on failures", () => {
    const job = create(5, { abortConfig: abortOn(20, 5) });
    vi.advanceTimersByTime(0);

    things(4).forEach((thingName) => update(thingName, "REJECTED"));

    expect(job.status).toBe("IN_PROGRESS");
  });

  it("times a thing out from its first start, however often it reports the start again", () => {
    create(2, { timeoutConfig: { inProgressTimeoutInMinutes: 3 } });
    vi.advanceTimersByTime(0);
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
    vi.advanceTimersByTime(0);
    update("unit-1", "SUCCEEDED");

    expect(() => update("unit-1", "IN_PROGRESS")).toThrow("is SUCCEEDED and cannot become");
  });

  it("hands a thing what it started first, then what waited longest", () => {
    const targets = [arnOf("unit-1")];
    for (const jobId of ["first", "second", "third"]) {
      jobs.create({ jobId, targets, document: "{}" });
      vi.advanceTimersByTime(1000);
    }
    const third = jobs.getExecution("third", "unit-1");
    third.job.update(third, report("IN_PROGRESS"));

    expect(jobs.pendingFor("unit-1").map(({ job }) => job.id)).toEqual([
      "third",
      "first",
      "second",
    ]);
  });
});
