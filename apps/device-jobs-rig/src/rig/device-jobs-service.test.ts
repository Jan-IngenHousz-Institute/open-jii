import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { arnOf } from "../../test/rig-bench.ts";
import { DeviceError } from "./device-error.ts";
import { DeviceJobsService } from "./device-jobs-service.ts";
import { JobRegistry } from "./job-registry.ts";
import { ObjectStore } from "./object-store.ts";
import { ThingRegistry } from "./thing-registry.ts";

const THING = "unit-1";

describe("DeviceJobsService", () => {
  let jobs: JobRegistry;
  let service: DeviceJobsService;

  beforeEach(async () => {
    const things = new ThingRegistry();
    things.add(THING);
    jobs = new JobRegistry(things, { minuteMs: 60_000, offerDelayMs: 0, cancelDelayMs: 0 });
    service = new DeviceJobsService(jobs, new ObjectStore(() => "https://127.0.0.1"));

    const isOffered = new Promise((resolve) => jobs.once("execution", resolve));
    jobs.create({ jobId: "job", targets: [arnOf(THING)], document: JSON.stringify({ a: 1 }) });
    await isOffered;
  });

  afterEach(() => jobs.dispose());

  const bytesOf = (body: object | string) =>
    Buffer.from(typeof body === "string" ? body : JSON.stringify(body));

  const ask = (request: string, body: object = {}) => service.answer(THING, request, bytesOf(body));

  /** What the broker sends on the `/rejected` topic. */
  const refusalOf = (request: string, body: object | string) => {
    try {
      service.answer(THING, request, bytesOf(body));
    } catch (error) {
      if (error instanceof DeviceError) {
        return service.refuse(error, bytesOf(body));
      }
      throw error;
    }
    throw new Error(`${request} was not refused`);
  };

  it("gives the next job as it stands, with its document unless the unit leaves that out", () => {
    ask("job/update", { status: "IN_PROGRESS", statusDetails: { step: "one" } });

    expect(ask("$next/get")).toMatchObject({
      execution: {
        jobId: "job",
        status: "IN_PROGRESS",
        statusDetails: { step: "one" },
        versionNumber: 2,
        jobDocument: { a: 1 },
      },
    });
    expect(ask("$next/get", { includeJobDocument: false })).not.toHaveProperty(
      "execution.jobDocument",
    );
  });

  it("names the asker, the time and the execution's state when a report meets another state", () => {
    const stale = { status: "SUCCEEDED", expectedVersion: 9, clientToken: "mine" };
    const mismatch = refusalOf("job/update", stale);
    expect(mismatch).toHaveProperty("timestamp", expect.any(Number));
    expect(mismatch).toMatchObject({
      code: "VersionMismatch",
      clientToken: "mine",
      executionState: { status: "QUEUED", statusDetails: {}, versionNumber: 1 },
    });

    ask("job/update", { status: "FAILED", statusDetails: { reason: "broken" } });
    expect(refusalOf("job/update", { status: "SUCCEEDED" })).toMatchObject({
      code: "InvalidStateTransition",
      executionState: {
        status: "FAILED",
        statusDetails: { reason: "broken" },
        versionNumber: 2,
      },
    });
  });

  it.each([
    ["job/update", { status: "CANCELED", clientToken: "mine" }, "InvalidRequest"],
    ["other/update", { status: "SUCCEEDED", clientToken: "mine" }, "ResourceNotFound"],
    ["job/other/update", { clientToken: "mine" }, "InvalidTopic"],
    ["job/update/update", { clientToken: "mine" }, "InvalidTopic"],
  ])("refuses %s with %j as %s, without a state", (request, body, code) => {
    expect(refusalOf(request, body)).toMatchObject({
      code,
      clientToken: "mine",
      executionState: undefined,
    });
  });

  it("refuses what is not JSON, which names no asker", () => {
    expect(refusalOf("job/update", "{")).toMatchObject({
      code: "InvalidJson",
      clientToken: undefined,
    });
  });

  it("refuses a step timeout, and says why", () => {
    const refusal = refusalOf("job/update", { status: "IN_PROGRESS", stepTimeoutInMinutes: 5 });

    expect(refusal).toMatchObject({ code: "InvalidRequest" });
    expect(refusal).toHaveProperty(
      "message",
      expect.stringContaining("the rig runs no step timeout"),
    );
  });

  it.each([
    ["an empty reason", { reason: "" }],
    ["a line break in a reason", { reason: "two\nlines" }],
    [
      "an eleventh pair",
      Object.fromEntries(Array.from({ length: 11 }, (_, index) => [`key-${index}`, "value"])),
    ],
  ])("refuses a report with %s", (_name, statusDetails) => {
    expect(refusalOf("job/update", { status: "FAILED", statusDetails })).toMatchObject({
      code: "InvalidRequest",
    });
  });
});
