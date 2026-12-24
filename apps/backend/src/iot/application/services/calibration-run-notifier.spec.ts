import { Logger } from "@nestjs/common";
import type { MockInstance } from "vitest";

import { calibrationDefinitions, eq, iotDevices } from "@repo/database";

import { AuthorizationService } from "../../../authorization/authorization.service";
import { AppError, assertSuccess, failure } from "../../../common/utils/fp-utils";
import { NotificationDispatchService } from "../../../notifications/application/services/notification-dispatch.service";
import { SharingRepository } from "../../../sharing/core/repositories/sharing.repository";
import {
  calibrationDeliveries,
  calibrationNotifications,
  heardBy,
  seedCalibrationAudience,
} from "../../../test/calibration-audience";
import type { CalibrationAudience } from "../../../test/calibration-audience";
import { notificationsFor } from "../../../test/resource-audience";
import { TestHarness } from "../../../test/test-harness";
import { IotCalibrationDefinitionRepository } from "../../core/repositories/iot-calibration-definition.repository";
import { IotCalibrationRunRepository } from "../../core/repositories/iot-calibration-run.repository";
import { CalibrationRunNotifier } from "./calibration-run-notifier";

describe("CalibrationRunNotifier", () => {
  const testApp = TestHarness.App;
  let notifier: CalibrationRunNotifier;
  let runRepository: IotCalibrationRunRepository;
  let audience: CalibrationAudience;
  let run: {
    id: string;
    deviceId: string;
    definitionId: string;
    requestedBy: string;
    sittingId: string | null;
  };
  let error: MockInstance;
  let requesterGrantId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    notifier = testApp.module.get(CalibrationRunNotifier);
    runRepository = testApp.module.get(IotCalibrationRunRepository);
    audience = await seedCalibrationAudience(testApp);
    // Only someone who can work on the device starts a run, so the requester holds Can edit.
    const grant = await testApp.addResourceGrant({
      resourceType: "device",
      resourceId: audience.deviceId,
      granteeType: "user",
      granteeId: audience.requester,
      role: "admin",
    });
    requesterGrantId = grant.id;

    const definitionId = await createDefinition("PAR sweep");

    const created = await runRepository.create({
      definitionId,
      deviceId: audience.deviceId,
      definitionVersionId: null,

      requestedBy: audience.requester,
      inputSource: "external_bench",
      status: "computed",
      blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
    });
    assertSuccess(created);
    run = created.value;

    error = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });

  async function createDefinition(name: string): Promise<string> {
    const definition = await testApp.module.get(IotCalibrationDefinitionRepository).create(
      {
        family: "minipar",
        name,
        description: null,
        captureProcedure: {
          instruments: [{ role: "dut" }],
          steps: [
            {
              kind: "read",
              series: "par_sweep",
              read: [{ instrument: "dut", command: "get_par", as: "par_raw" }],
            },
          ],
        },
        script: "submit({})",
        outputSchema: { blocks: { par: { spec: { type: "number" } } } },
        minFirmwareVersion: null,
      },
      audience.owner,
    );
    assertSuccess(definition);
    return definition.value[0].id;
  }

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const row = (type: string, actorId: string) => (recipientId: string) => ({
    type,
    recipientId,
    actorId,
    resourceType: "device",
    resourceId: audience.deviceId,
    params: { deviceName: "Test device", definitionName: "PAR sweep" },
  });

  const loggedFor = (msg: string, runId = run.id): unknown =>
    expect.objectContaining({
      msg: expect.stringContaining(msg) as string,
      operation: "testOperation",
      runId,
      deviceId: audience.deviceId,
    });

  const nobodyHeard = async (dispatch: MockInstance) => {
    expect(dispatch).not.toHaveBeenCalled();
    expect(await calibrationNotifications(testApp, audience)).toEqual(
      heardBy(audience, [], () => null),
    );
  };

  const spyOnDispatch = () => vi.spyOn(testApp.module.get(NotificationDispatchService), "dispatch");

  it("tells the owner and the device's managers that a run is waiting", async () => {
    await notifier.runAwaitingApproval("testOperation", run);

    expect(await calibrationNotifications(testApp, audience)).toEqual(
      heardBy(
        audience,
        ["owner", "manager"],
        row("calibration_run_awaiting_approval", audience.requester),
      ),
    );
    expect(error).not.toHaveBeenCalled();
  });

  // The owner wrote the calibration and keeps it private; the device's other manager has
  // to approve the run all the same, but without learning what the calibration is called.
  it("leaves the name out for a manager who cannot open a private calibration", async () => {
    await testApp.database
      .update(calibrationDefinitions)
      .set({ visibility: "private" })
      .where(eq(calibrationDefinitions.id, run.definitionId));

    await notifier.runAwaitingApproval("testOperation", run);

    const notifications = await calibrationNotifications(testApp, audience);
    expect(notifications.owner).toEqual([
      expect.objectContaining({
        type: "calibration_run_awaiting_approval",
        params: { deviceName: "Test device", definitionName: "PAR sweep" },
      }),
    ]);
    expect(notifications.manager).toEqual([
      expect.objectContaining({
        type: "calibration_run_awaiting_approval",
        params: { deviceName: "Test device" },
      }),
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  describe("a sitting", () => {
    const computedRun = async ({
      sittingId,
      deviceId = audience.deviceId,
      definitionId = run.definitionId,
      requestedBy = audience.requester,
    }: {
      sittingId?: string;
      deviceId?: string;
      definitionId?: string;
      requestedBy?: string;
    } = {}) => {
      const created = await runRepository.create({
        definitionId,
        deviceId,
        definitionVersionId: null,
        requestedBy,
        inputSource: "bench_wizard",
        status: "computed",
        blocks: { par: { status: "computed", coefficients: { spec: 1.19 } } },
        sittingId,
      });
      assertSuccess(created);
      return created.value;
    };

    const heardOnce = () =>
      heardBy(
        audience,
        ["owner", "manager"],
        row("calibration_run_awaiting_approval", audience.requester),
      );

    it("asks once for two runs of one sitting", async () => {
      const sittingId = crypto.randomUUID();

      await notifier.runAwaitingApproval("testOperation", await computedRun({ sittingId }));
      await notifier.runAwaitingApproval("testOperation", await computedRun({ sittingId }));

      expect(await calibrationNotifications(testApp, audience)).toEqual(heardOnce());
      expect(await calibrationDeliveries(testApp, audience)).toEqual(
        heardBy(audience, ["owner", "manager"], () => ({
          type: "calibration_run_awaiting_approval",
          status: "pending",
        })),
      );
    });

    it("asks again for a run of another sitting", async () => {
      await notifier.runAwaitingApproval(
        "testOperation",
        await computedRun({ sittingId: crypto.randomUUID() }),
      );
      await notifier.runAwaitingApproval(
        "testOperation",
        await computedRun({ sittingId: crypto.randomUUID() }),
      );

      const held = await calibrationNotifications(testApp, audience);
      expect(held.owner).toHaveLength(2);
      expect(held.manager).toHaveLength(2);
    });

    it("asks once for each calibration a sitting runs", async () => {
      const sittingId = crypto.randomUUID();
      const otherDefinitionId = await createDefinition("Spectral sweep");

      for (const definitionId of [run.definitionId, otherDefinitionId, otherDefinitionId]) {
        await notifier.runAwaitingApproval(
          "testOperation",
          await computedRun({ sittingId, definitionId }),
        );
      }

      const held = await calibrationNotifications(testApp, audience);
      expect(held.owner).toHaveLength(2);
      expect(held.manager).toHaveLength(2);
    });

    // A sitting id read off someone's run history keeps no notice of theirs from anyone.
    it("asks again for a run another person names the same sitting on", async () => {
      const sittingId = crypto.randomUUID();
      const otherRequester = await testApp.createTestUser({ name: "Other Requester" });

      await notifier.runAwaitingApproval("testOperation", await computedRun({ sittingId }));
      await notifier.runAwaitingApproval(
        "testOperation",
        await computedRun({ sittingId, requestedBy: otherRequester }),
      );

      const held = await calibrationNotifications(testApp, audience);
      expect(held.owner).toHaveLength(2);
      expect(held.manager).toHaveLength(2);
    });

    it("asks for every run that belongs to no sitting", async () => {
      await notifier.runAwaitingApproval("testOperation", await computedRun());
      await notifier.runAwaitingApproval("testOperation", await computedRun());

      const held = await calibrationNotifications(testApp, audience);
      expect(held.owner).toHaveLength(2);
      expect(held.manager).toHaveLength(2);
    });

    it("asks a manager only a later unit's device has, once", async () => {
      const sittingId = crypto.randomUUID();
      const { id: secondDeviceId } = await testApp.createIotDevice({
        deviceType: "minipar",
        createdBy: audience.owner,
        organizationId: audience.organizationId,
      });
      const secondManager = await testApp.createTestUser({ name: "Second Device Manager" });
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: secondDeviceId,
        granteeType: "user",
        granteeId: secondManager,
        role: "admin",
      });

      await notifier.runAwaitingApproval("testOperation", await computedRun({ sittingId }));
      await notifier.runAwaitingApproval(
        "testOperation",
        await computedRun({ sittingId, deviceId: secondDeviceId }),
      );

      expect(await calibrationNotifications(testApp, audience)).toEqual(heardOnce());
      expect(await notificationsFor(testApp, secondManager)).toEqual([
        expect.objectContaining({
          type: "calibration_run_awaiting_approval",
          resourceId: secondDeviceId,
        }),
      ]);
    });
  });

  it.each(["approved", "rejected"] as const)(
    "tells the requester the run was %s",
    async (decision) => {
      await notifier.runReviewed("testOperation", decision, run, audience.manager);

      expect(await calibrationNotifications(testApp, audience)).toEqual(
        heardBy(audience, ["requester"], row(`calibration_run_${decision}`, audience.manager)),
      );
      expect(error).not.toHaveBeenCalled();
    },
  );

  describe.each([
    ["runAwaitingApproval", (r: typeof run) => notifier.runAwaitingApproval("testOperation", r)],
    [
      "runReviewed",
      (r: typeof run) => notifier.runReviewed("testOperation", "approved", r, audience.manager),
    ],
  ] as const)("%s", (_, notify) => {
    it("notifies nobody and logs when the names cannot be read", async () => {
      vi.spyOn(runRepository, "findRunLabels").mockResolvedValue(
        failure(AppError.internal("Database unavailable")),
      );

      const dispatch = spyOnDispatch();

      await notify(run);

      await nobodyHeard(dispatch);
      expect(error).toHaveBeenCalledExactlyOnceWith(
        loggedFor("Could not name the run's device and definition"),
      );
    });

    it("notifies nobody and logs when the run does not exist", async () => {
      const missing = { ...run, id: crypto.randomUUID() };

      const dispatch = spyOnDispatch();

      await notify(missing);

      await nobodyHeard(dispatch);
      expect(error).toHaveBeenCalledExactlyOnceWith(
        loggedFor("Could not name the run's device and definition", missing.id),
      );
    });
  });

  it("notifies nobody and logs when the device's managers cannot be read", async () => {
    vi.spyOn(testApp.module.get(SharingRepository), "listAdminIds").mockResolvedValue(
      failure(AppError.internal("Database unavailable")),
    );

    const dispatch = spyOnDispatch();

    await notifier.runAwaitingApproval("testOperation", run);

    await nobodyHeard(dispatch);
    expect(error).toHaveBeenCalledExactlyOnceWith(
      loggedFor("Could not read who manages the device"),
    );
  });

  it("logs when the waiting run cannot be dispatched", async () => {
    vi.spyOn(testApp.module.get(NotificationDispatchService), "dispatch").mockResolvedValue(
      failure(AppError.internal("Database unavailable")),
    );

    await notifier.runAwaitingApproval("testOperation", run);

    expect(error).toHaveBeenCalledExactlyOnceWith(
      loggedFor("Failed to notify the device's managers, the run was still recorded"),
    );
  });

  it.each(["approved", "rejected"] as const)(
    "logs that the run was still %s when the decision cannot be dispatched",
    async (decision) => {
      vi.spyOn(testApp.module.get(NotificationDispatchService), "dispatch").mockResolvedValue(
        failure(AppError.internal("Database unavailable")),
      );

      await notifier.runReviewed("testOperation", decision, run, audience.manager);

      expect(error).toHaveBeenCalledExactlyOnceWith(
        loggedFor(`Failed to notify the requester, the run was still ${decision}`),
      );
    },
  );

  describe("a requester who can no longer read the device", () => {
    let info: MockInstance;

    beforeEach(() => {
      info = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    });

    const nobodyTold = async (dispatch: MockInstance) => {
      await nobodyHeard(dispatch);
      expect(await calibrationDeliveries(testApp, audience)).toEqual(
        heardBy(audience, [], () => null),
      );
      expect(info).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: "The requester can no longer read the device, the decision was not sent",
          operation: "testOperation",
          runId: run.id,
          deviceId: audience.deviceId,
          requesterId: audience.requester,
        }),
      );
      expect(error).not.toHaveBeenCalled();
    };

    it("is not told of an approval once their grant is removed", async () => {
      await testApp.removeResourceGrant(requesterGrantId);
      const dispatch = spyOnDispatch();

      await notifier.runReviewed("testOperation", "approved", run, audience.manager);

      await nobodyTold(dispatch);
    });

    it("is not told of a rejection once the device moved to an organization they are not in", async () => {
      await testApp.removeResourceGrant(requesterGrantId);
      await testApp.addOrganizationMember(audience.organizationId, audience.requester, "member");
      await testApp.database
        .update(iotDevices)
        .set({ organizationId: await testApp.createOrganization() })
        .where(eq(iotDevices.id, audience.deviceId));
      const dispatch = spyOnDispatch();

      await notifier.runReviewed("testOperation", "rejected", run, audience.manager);

      await nobodyTold(dispatch);
    });

    it("is not told, and the failure is logged, when the check cannot be made", async () => {
      vi.spyOn(testApp.module.get(AuthorizationService), "can").mockRejectedValue(
        new Error("connection terminated"),
      );
      const dispatch = spyOnDispatch();

      await notifier.runReviewed("testOperation", "approved", run, audience.manager);

      await nobodyHeard(dispatch);
      expect(error).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          msg: "Could not check the requester can still read the device, the decision was not sent",
          operation: "testOperation",
          runId: run.id,
          deviceId: audience.deviceId,
          requesterId: audience.requester,
        }),
      );
    });
  });
});
