import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { CronExpression, SchedulerRegistry } from "@nestjs/schedule";

import { scheduledTaskLeases, sql } from "@repo/database";

import type { DeviceMaintenanceMode } from "../../../common/config/iot.config";
import { AnalyticsAdapter } from "../../../common/modules/analytics/analytics.adapter";
import { AwsAdapter } from "../../../common/modules/aws/aws.adapter";
import { ErrorCodes } from "../../../common/utils/error-codes";
import { AppError, assertSuccess, failure, success } from "../../../common/utils/fp-utils";
import { barrier } from "../../../test/barrier";
import { TestHarness } from "../../../test/test-harness";
import { ScheduledTaskLeaseRepository } from "../../core/repositories/scheduled-task-lease.repository";
import { AttachJobsPolicyStep } from "./attach-jobs-policy.step";
import { DEVICE_MAINTENANCE_STEPS } from "./device-maintenance-step";
import type { DeviceMaintenanceStep } from "./device-maintenance-step";
import {
  DEVICE_MAINTENANCE,
  DEVICE_MAINTENANCE_LEASE_MS,
  DeviceMaintenanceService,
} from "./device-maintenance.service";

describe("DeviceMaintenanceService", () => {
  const testApp = TestHarness.App;
  let leases: ScheduledTaskLeaseRepository;
  let attachJobsPolicy: AttachJobsPolicyStep;
  let aws: AwsAdapter;
  let analytics: AnalyticsAdapter;
  let reportError: ReturnType<typeof vi.spyOn>;
  let logs: unknown[];
  let userId: string;
  /** The certificates that carry the jobs policy, as AWS would keep them. */
  let carriers: string[];
  let attached: string[];

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
    leases = testApp.module.get(ScheduledTaskLeaseRepository);
    attachJobsPolicy = testApp.module.get(AttachJobsPolicyStep);
    aws = testApp.module.get(AwsAdapter);
    analytics = testApp.module.get(AnalyticsAdapter);

    carriers = [];
    attached = [];
    vi.spyOn(aws, "listJobsPolicyTargets").mockImplementation(() =>
      Promise.resolve(success([...carriers])),
    );
    vi.spyOn(aws, "attachJobsPolicy").mockImplementation((certificateArn) => {
      attached.push(certificateArn);
      carriers.push(certificateArn);
      return Promise.resolve(success(undefined));
    });
    reportError = vi.spyOn(analytics, "reportError").mockImplementation(() => {
      /* no-op */
    });
    logs = [];
    vi.spyOn(Logger.prototype, "log").mockImplementation((entry: unknown) => {
      logs.push(entry);
    });
  });

  afterEach(() => {
    testApp.afterEach();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  function backendCopy(
    mode: DeviceMaintenanceMode,
    steps: DeviceMaintenanceStep[] = [attachJobsPolicy],
  ): DeviceMaintenanceService {
    const config = new ConfigService({ iot: { deviceMaintenanceMode: mode } });
    return new DeviceMaintenanceService(steps, leases, config, analytics);
  }

  async function devicesWithout(count: number): Promise<{ id: string; certificateArn: string }[]> {
    const devices: { id: string; certificateArn: string }[] = [];
    for (let index = 0; index < count; index++) {
      const certificateArn = `arn:cert/${index}`;
      const { id } = await testApp.createIotDevice({
        createdBy: userId,
        status: "active",
        certificateArn,
      });
      devices.push({ id, certificateArn });
    }
    return devices.sort((a, b) => a.id.localeCompare(b.id));
  }

  async function leaseRunsOut(): Promise<void> {
    await testApp.database.update(scheduledTaskLeases).set({
      claimedAt: sql`${scheduledTaskLeases.claimedAt}
        - make_interval(secs => ${DEVICE_MAINTENANCE_LEASE_MS / 1000})`,
    });
  }

  const logged = (key: "wouldChange" | "changed"): unknown[] =>
    logs.flatMap((entry) =>
      typeof entry === "object" && entry !== null && key in entry
        ? [new Map<string, unknown>(Object.entries(entry)).get(key)]
        : [],
    );

  it("only logs the devices it would change in list mode", async () => {
    const devices = await devicesWithout(2);

    await backendCopy("list").run();

    expect(logged("wouldChange")).toEqual([devices.map(({ id }) => id)]);
    expect(logged("changed")).toEqual([]);
    expect(attached).toEqual([]);
  });

  it("logs its list, changes it in apply mode, and finds nothing on a second run", async () => {
    const devices = await devicesWithout(2);
    const ids = devices.map(({ id }) => id);
    const backend = backendCopy("apply");

    await backend.run();
    await leaseRunsOut();
    await backend.run();

    expect(attached).toEqual(devices.map(({ certificateArn }) => certificateArn));
    expect(logged("wouldChange")).toEqual([ids, []]);
    expect(logged("changed")).toEqual([ids, []]);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("changes each device once when two copies of the backend run it at once", async () => {
    const devices = await devicesWithout(5);

    await Promise.all([backendCopy("apply").run(), backendCopy("apply").run()]);

    expect([...attached].sort()).toEqual(
      devices.map(({ certificateArn }) => certificateArn).sort(),
    );
    expect(logged("wouldChange")).toHaveLength(1);
    expect(logs).toContainEqual(
      expect.objectContaining({
        msg: "Device maintenance skipped: another copy of the backend is running it",
      }),
    );
  });

  it("does not run again for a copy whose schedule fires a little later", async () => {
    await devicesWithout(1);
    await backendCopy("list").run();

    await backendCopy("list").run();

    expect(logged("wouldChange")).toHaveLength(1);
  });

  it("runs again once the lease of a crashed copy runs out", async () => {
    await devicesWithout(1);
    const crashed = await leases.claim(DEVICE_MAINTENANCE, DEVICE_MAINTENANCE_LEASE_MS);
    assertSuccess(crashed);
    expect(crashed.value).not.toBeNull();

    await backendCopy("apply").run();
    expect(attached).toEqual([]);

    await leaseRunsOut();
    await backendCopy("apply").run();
    expect(attached).toEqual(["arn:cert/0"]);
  });

  it("stops before its next change once another copy took over its lease", async () => {
    const devices = await devicesWithout(3);
    const warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => {
      /* no-op */
    });
    vi.spyOn(aws, "attachJobsPolicy").mockImplementationOnce(async (certificateArn) => {
      attached.push(certificateArn);
      await leaseRunsOut();
      assertSuccess(await leases.claim(DEVICE_MAINTENANCE, DEVICE_MAINTENANCE_LEASE_MS));
      return success(undefined);
    });
    const listNext = vi.fn<DeviceMaintenanceStep["listChanges"]>();

    await backendCopy("apply", [attachJobsPolicy, { name: "next", listChanges: listNext }]).run();

    expect(attached).toEqual([devices[0].certificateArn]);
    expect(logged("changed")).toEqual([[devices[0].id]]);
    expect(listNext).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        msg: "Device maintenance stopped: another copy of the backend took over its lease",
      }),
    );
  });

  it("finishes the change under way and starts no other when the backend shuts down", async () => {
    const devices = await devicesWithout(2);
    const started = barrier();
    const answered = barrier();
    vi.spyOn(aws, "attachJobsPolicy").mockImplementationOnce(async (certificateArn) => {
      started.release();
      await answered.wait;
      attached.push(certificateArn);
      return success(undefined);
    });
    const backend = backendCopy("apply");

    const run = backend.runOnSchedule();
    await started.wait;
    const shutdown = backend.onApplicationShutdown();
    answered.release();
    await Promise.all([run, shutdown]);

    expect(attached).toEqual([devices[0].certificateArn]);
    expect(logged("changed")).toEqual([[devices[0].id]]);
  });

  it("goes on past a device that fails, and reports the step once with its fingerprint", async () => {
    const devices = await devicesWithout(3);
    const error = AppError.internal("denied", ErrorCodes.AWS_IOT_ATTACH_CERT_POLICY_FAILED);
    const errorSpy = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {
      /* no-op */
    });
    vi.spyOn(aws, "attachJobsPolicy")
      .mockResolvedValueOnce(failure(error))
      .mockResolvedValueOnce(failure(AppError.internal("denied again")));

    await backendCopy("apply").run();

    expect(logged("changed")).toEqual([[devices[2].id]]);
    expect(errorSpy).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        stage: "attach-jobs-policy",
        failed: [devices[0].id, devices[1].id],
      }),
    );
    expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
      operation: "device-maintenance",
      stage: "attach-jobs-policy",
      error_code: ErrorCodes.DEVICE_MAINTENANCE_FAILED,
      failed_changes: 2,
      $exception_fingerprint: "device-maintenance:attach-jobs-policy",
    });
  });

  it("runs the next step after one that fails or throws, and reports each on its own", async () => {
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => {
      /* no-op */
    });
    const thrown = new Error("a bug");
    const steps: DeviceMaintenanceStep[] = [
      { name: "fails", listChanges: () => Promise.resolve(failure(AppError.internal("down"))) },
      { name: "throws", listChanges: () => Promise.reject(thrown) },
      {
        name: "works",
        listChanges: () =>
          Promise.resolve(success([{ subject: "a", apply: () => Promise.resolve(success(true)) }])),
      },
    ];

    await backendCopy("apply", steps).run();

    expect(logged("changed")).toEqual([["a"]]);
    expect(reportError).toHaveBeenCalledTimes(2);
    expect(reportError).toHaveBeenNthCalledWith(
      1,
      expect.any(AppError),
      expect.objectContaining({ $exception_fingerprint: "device-maintenance:fails" }),
    );
    expect(reportError).toHaveBeenNthCalledWith(
      2,
      thrown,
      expect.objectContaining({ $exception_fingerprint: "device-maintenance:throws" }),
    );
  });

  it("reports a lease it could not claim, and one it could not renew, and changes nothing", async () => {
    await devicesWithout(1);
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => {
      /* no-op */
    });
    const error = AppError.repositoryError("connection reset");
    vi.spyOn(leases, "claim").mockResolvedValueOnce(failure(error));
    vi.spyOn(leases, "renew").mockResolvedValueOnce(failure(error));

    await backendCopy("apply").run();
    await backendCopy("apply").run();

    expect(attached).toEqual([]);
    expect(reportError).toHaveBeenCalledTimes(2);
    expect(reportError).toHaveBeenLastCalledWith(
      error,
      expect.objectContaining({ $exception_fingerprint: "device-maintenance:lease" }),
    );
  });

  it("runs at four in the morning, in UTC", () => {
    const { cronTime } = testApp.module.get(SchedulerRegistry).getCronJob(DEVICE_MAINTENANCE);

    expect(cronTime.source).toBe(CronExpression.EVERY_DAY_AT_4AM);
    expect(cronTime.timeZone).toBe("UTC");
  });

  it("is wired with the jobs policy step", () => {
    expect(testApp.module.get(DEVICE_MAINTENANCE_STEPS)).toEqual([attachJobsPolicy]);
    expect(testApp.module.get(DeviceMaintenanceService)).toBeInstanceOf(DeviceMaintenanceService);
  });
});
