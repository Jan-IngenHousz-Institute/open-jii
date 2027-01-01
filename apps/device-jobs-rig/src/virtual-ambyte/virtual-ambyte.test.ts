import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ImageSigner } from "../../test/image-signer.ts";
import { RigBench } from "../../test/rig-bench.ts";
import { FIRST_MANIFEST } from "../../test/storage-manifest-bytes.ts";
import type { Behaviour } from "./behaviour.ts";
import { buildExampleImage } from "./example-image.ts";
import { JobsConnection } from "./jobs-connection.ts";
import type { FleetSettings } from "./virtual-fleet.ts";

/** Short enough to wait for a timeout, and long enough for a slow machine to see what precedes it. */
const MINUTE_MS = 4000;
const image = buildExampleImage("1.3.0");

describe("a virtual Ambyte that is offered a firmware job", () => {
  let bench: RigBench;
  let downloads: string[];

  beforeEach(async () => {
    bench = await RigBench.start({ minuteMs: MINUTE_MS });
    downloads = [];
    bench.rig.downloads.on("download", (path) => downloads.push(path));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await bench.stop();
  });

  const start = (
    members: Record<string, Behaviour>,
    settings: Partial<Omit<FleetSettings, "members">> = {},
  ) =>
    bench.startFleet({
      members: Object.entries(members).map(([thingName, behaviour]) => ({ thingName, behaviour })),
      ...settings,
    });

  const historyOf = (thingName: string) => {
    const history: string[] = [];
    bench.rig.jobs.on("execution", (execution) => {
      if (execution.thingName === thingName) {
        history.push(`${execution.status} ${execution.statusDetails.reason ?? ""}`.trim());
      }
    });
    return history;
  };

  /** Long enough for several of the units' retries. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

  it("runs a rollout with each unit ending as its behaviour says", async () => {
    await start({ a: "healthy", b: "healthy", c: "healthy", d: "rolls-back", e: "never-connects" });
    const healthy = historyOf("a");
    await bench.createJob(
      "rollout",
      ["a", "b", "c", "d", "e"],
      await bench.publish(image, "v1.3.0"),
    );

    const succeeded = { reason: "running this version", runningVersion: "1.3.0" };
    expect(await bench.outcome("rollout", "a", "SUCCEEDED")).toEqual(succeeded);
    expect(await bench.outcome("rollout", "b", "SUCCEEDED")).toEqual(succeeded);
    expect(await bench.outcome("rollout", "c", "SUCCEEDED")).toEqual(succeeded);
    expect(await bench.outcome("rollout", "d", "FAILED")).toEqual({
      reason: "new image rolled back after reboot",
      runningVersion: "1.2.0",
    });
    expect(await bench.outcome("rollout", "e", "QUEUED")).toEqual({});

    expect(healthy).toEqual([
      "QUEUED",
      "IN_PROGRESS downloading",
      "SUCCEEDED running this version",
    ]);
    expect(downloads).toHaveLength(4);
  });

  it("installs without reporting the start when its job topics are not granted yet", async () => {
    await start({ unit: "healthy" });
    const history = historyOf("unit");
    vi.spyOn(JobsConnection.prototype, "isAuthorized", "get").mockReturnValueOnce(false);

    await bench.createJob("silent", ["unit"], await bench.publish(image, "v1.3.0"));

    await bench.outcome("silent", "unit", "SUCCEEDED");
    expect(history).toEqual(["QUEUED", "SUCCEEDED running this version"]);
    expect(bench.activityOf("unit")).toContain(
      "not reporting IN_PROGRESS: job topics not granted on this connection",
    );
  });

  it("takes a job that was queued before it came online", async () => {
    bench.addThings("late");
    await bench.createJob("early", ["late"], await bench.publish(image, "v1.3.0"));
    await vi.waitFor(() => bench.describeExecution("early", "late"));

    await start({ late: "healthy" });

    expect(await bench.outcome("early", "late", "SUCCEEDED")).toMatchObject({
      runningVersion: "1.3.0",
    });
  });

  it("succeeds without a download when it already runs the version", async () => {
    await start({ unit: "healthy" }, { runningVersion: "1.3.0" });
    await bench.createJob("same", ["unit"], await bench.publish(image, "v1.3.0"));

    expect(await bench.outcome("same", "unit", "SUCCEEDED")).toEqual({
      reason: "running this version",
      runningVersion: "1.3.0",
    });
    expect(downloads).toEqual([]);
  });

  it("rejects a job for another family and a malformed one, and downloads nothing", async () => {
    await start({ unit: "healthy" });
    const document = await bench.publish(image, "v1.3.0");

    await bench.createJob("ambit", ["unit"], { ...document, family: "ambit" });
    expect(await bench.outcome("ambit", "unit", "REJECTED")).toEqual({
      reason: "job is for another device family",
      runningVersion: "1.2.0",
    });

    await bench.createJob("malformed", ["unit"], { ...document, sha256: 7 });
    expect(await bench.outcome("malformed", "unit", "REJECTED")).toMatchObject({
      reason: "job document has no valid sha256",
    });
    expect(downloads).toEqual([]);
  });

  it("fails on another digest, another version and a missing image, and keeps its version", async () => {
    await start({ unit: "healthy" });
    const document = await bench.publish(image, "v1.3.0");

    await bench.createJob("digest", ["unit"], { ...document, sha256: "0".repeat(64) });
    expect(await bench.outcome("digest", "unit", "FAILED")).toEqual({
      reason: "sha256 mismatch: downloaded image is not the released one",
      runningVersion: "1.2.0",
    });

    await bench.createJob("version", ["unit"], { ...document, version: "v9.9.9\n" });
    expect(await bench.outcome("version", "unit", "FAILED")).toEqual({
      reason: "image is 1.3.0, job expects v9.9.9",
      runningVersion: "1.2.0",
    });

    const url = document.url.replace("firmware.bin", "missing.bin");
    await bench.createJob("missing", ["unit"], { ...document, url });
    expect(await bench.outcome("missing", "unit", "FAILED")).toEqual({
      reason: "ESP_FAIL",
      runningVersion: "1.2.0",
    });
  });

  it("checks the signature from the first signed release on", async () => {
    const signer = new ImageSigner();
    const signed = signer.sign(buildExampleImage("2.25.0", FIRST_MANIFEST));
    const settings = { runningVersion: "2.24.0", trustedKeyDigest: signer.keyDigest };
    await start({ trusting: "healthy", refusing: "refuses-signature" }, settings);

    await bench.createJob(
      "signed",
      ["trusting", "refusing"],
      await bench.publish(signed, "v2.25.0"),
    );
    expect(await bench.outcome("signed", "trusting", "SUCCEEDED")).toMatchObject({
      runningVersion: "2.25.0",
    });
    expect(await bench.outcome("signed", "refusing", "FAILED")).toEqual({
      reason: "signature_invalid",
      runningVersion: "2.24.0",
    });

    await bench.createJob("unsigned", ["trusting"], await bench.publish(image, "v1.3.0"));
    expect(await bench.outcome("unsigned", "trusting", "FAILED")).toEqual({
      reason: "signature_invalid",
      runningVersion: "2.25.0",
    });
  });

  it("asks for no job without the jobs policy", async () => {
    await start({ unit: "no-jobs-policy" });
    await bench.createJob("policy", ["unit"], await bench.publish(image, "v1.3.0"));

    await settle();
    expect(bench.activityOf("unit")).toEqual(["online, but the broker refused its job topics"]);
    expect(await bench.outcome("policy", "unit", "QUEUED")).toEqual({});
  });

  it.each<Behaviour>(["busy", "protects-before-install"])(
    "reports nothing while it is %s, and installs once that is over",
    async (behaviour) => {
      await start({ stuck: behaviour });
      await bench.createJob("held", ["stuck"], await bench.publish(image, "v1.3.0"));
      await settle();
      expect(await bench.describeExecution("held", "stuck")).toMatchObject({
        status: "QUEUED",
        versionNumber: 1,
      });
      expect(downloads).toEqual([]);

      await start({ recovering: behaviour }, { recoversAfter: 2 });
      await bench.createJob("later", ["recovering"], await bench.publish(image, "v1.3.0"));
      expect(await bench.outcome("later", "recovering", "SUCCEEDED")).toMatchObject({
        runningVersion: "1.3.0",
      });
    },
  );

  it("stays in progress when it protects its battery during the install, until AWS times it out", async () => {
    await start({ unit: "protects-during-install" });
    const history = historyOf("unit");
    await bench.createJob("held", ["unit"], await bench.publish(image, "v1.3.0"), {
      timeoutConfig: { inProgressTimeoutInMinutes: 1 },
    });

    await bench.outcome("held", "unit", "IN_PROGRESS");
    await settle();
    expect(await bench.outcome("held", "unit", "IN_PROGRESS")).toMatchObject({
      reason: "downloading",
    });

    await bench.outcome("held", "unit", "TIMED_OUT");
    expect(history).toEqual(["QUEUED", "IN_PROGRESS downloading", "TIMED_OUT downloading"]);
    expect(downloads).toEqual([]);
  });

  it("installs again on its retry when its battery recovers in time", async () => {
    await start({ unit: "protects-during-install" }, { recoversAfter: 1 });
    await bench.createJob("held", ["unit"], await bench.publish(image, "v1.3.0"));

    expect(await bench.outcome("held", "unit", "SUCCEEDED")).toMatchObject({
      runningVersion: "1.3.0",
    });
    expect(downloads).toHaveLength(1);
  });

  it("starts the job that waited behind a failed one at once, and not on its retry", async () => {
    const document = await bench.publish(image, "v1.3.0");
    bench.addThings("unit");
    await bench.createJob("first", ["unit"], { ...document, sha256: "0".repeat(64) });
    await vi.waitFor(() => bench.describeExecution("first", "unit"));
    await bench.createJob("second", ["unit"], document);
    await vi.waitFor(() => bench.describeExecution("second", "unit"));

    await start(
      { unit: "healthy" },
      { waits: { retryMs: 60_000, rebootMs: 20, healthGateMs: 300 } },
    );

    expect(await bench.outcome("first", "unit", "FAILED")).toMatchObject({
      reason: "sha256 mismatch: downloaded image is not the released one",
    });
    expect(await bench.outcome("second", "unit", "SUCCEEDED")).toMatchObject({
      runningVersion: "1.3.0",
    });
    expect(bench.activityOf("unit")).not.toContainEqual(expect.stringMatching(/asks again/));
  });

  it("starts the waiting job even when the broker acknowledges the failure after announcing it", async () => {
    const document = await bench.publish(image, "v1.3.0");
    await start(
      { unit: "healthy" },
      { waits: { retryMs: 60_000, rebootMs: 20, healthGateMs: 300 } },
    );
    vi.spyOn(JobsConnection.prototype, "report").mockImplementationOnce(async function (
      this: JobsConnection,
      ...report
    ) {
      await this.report(...report);
      await settle();
    });

    await bench.createJob("page", ["unit"], { ...document, url: "https://github.com/a/blob/b" });
    await bench.createJob("second", ["unit"], document);

    await bench.outcome("second", "unit", "SUCCEEDED");
    expect(await bench.outcome("page", "unit", "FAILED")).toMatchObject({
      reason: "bad url: a GitHub web page, not a file",
    });
    expect(bench.activityOf("unit")).not.toContainEqual(expect.stringMatching(/asks again/));
  });

  it("drops a job message above 16,384 bytes without an answer", async () => {
    await start({ unit: "healthy" });

    await bench.createJob("large", ["unit"], { filler: "x".repeat(16_384) });

    await vi.waitFor(() =>
      expect(bench.activityOf("unit")).toContainEqual(
        expect.stringMatching(/^dropped a message of/),
      ),
    );
    expect(await bench.outcome("large", "unit", "QUEUED")).toEqual({});
  });

  it("cancels one execution on that unit only, and a job on every unit that has not started", async () => {
    await start({ busy: "busy", other: "busy", done: "healthy", offline: "never-connects" });
    const document = await bench.publish(image, "v1.3.0");
    await bench.createJob("cancel", ["busy", "other", "done", "offline"], document);
    await bench.outcome("cancel", "done", "SUCCEEDED");

    await bench.cancelExecution("cancel", "busy");
    await bench.outcome("cancel", "busy", "CANCELED");
    await bench.outcome("cancel", "other", "QUEUED");

    await bench.cancelJob("cancel");
    await bench.outcome("cancel", "other", "CANCELED");
    await bench.outcome("cancel", "offline", "CANCELED");
    await bench.outcome("cancel", "done", "SUCCEEDED");
  });

  it("runs a hundred and twenty units at once, in two jobs", async () => {
    const names = Array.from({ length: 120 }, (_, index) => `unit-${index + 1}`);
    await start(Object.fromEntries(names.map((name) => [name, "healthy"])));
    const document = await bench.publish(image, "v1.3.0");

    await bench.createJob("first", names.slice(0, 100), document);
    await bench.createJob("second", names.slice(100), document);

    await vi.waitFor(
      async () => {
        const jobs = await Promise.all(["first", "second"].map((id) => bench.describeJob(id)));
        expect(jobs.map((job) => job?.jobProcessDetails?.numberOfSucceededThings)).toEqual([
          100, 20,
        ]);
        expect(jobs.map((job) => job?.status)).toEqual(["COMPLETED", "COMPLETED"]);
      },
      { timeout: 15_000, interval: 100 },
    );
  });
});
