import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type {
  CredentialsAction,
  DeviceActionList,
  FlashAction,
} from "@repo/api/domains/iot/device-action/iot-device-action.schema";
import { deviceActions } from "@repo/database";

import { AuthorizationService } from "../../authorization/authorization.service";
import { assertSuccess } from "../../common/utils/fp-utils";
import { TestHarness } from "../../test/test-harness";
import type { SuperTestResponse } from "../../test/test-harness";
import { IotDeviceActionRepository } from "../core/repositories/iot-device-action.repository";

const RELEASE = { tag: "v1.4.0-rc.3", version: "1.4.0" };

const FAILURE = {
  step: "write_app",
  code: "UNIT_MISMATCH",
  values: { deviceSerial: "A4:CF:12:AA:93:B0", reportedSerial: "a4cf12aa93b1" },
  deviceMessage: "E (412) esp_image: image at 0x10000 has invalid magic byte",
};

describe("IotDeviceActionController", () => {
  const testApp = TestHarness.App;
  let userId: string;
  let deviceId: string;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    deviceId = (await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" })).id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  function startPath(onDevice = deviceId) {
    return testApp.resolveOrpcPath(contract.iot.startDeviceFlash, { deviceId: onDevice });
  }

  function finishPath(flashId: string, onDevice = deviceId) {
    return testApp.resolveOrpcPath(contract.iot.finishDeviceFlash, {
      deviceId: onDevice,
      flashId,
    });
  }

  function listPath() {
    return testApp.resolveOrpcPath(contract.iot.listDeviceActions, { deviceId });
  }

  async function startFlash(release = RELEASE): Promise<SuperTestResponse<FlashAction>> {
    return testApp.post(startPath()).withAuth(userId).send(release).expect(StatusCodes.CREATED);
  }

  describe("startDeviceFlash", () => {
    it("records the release as a started bench flash (201)", async () => {
      const response = await startFlash();

      expect(response.body).toMatchObject({
        deviceId,
        kind: "flash",
        channel: "bench",
        performedBy: { id: userId, name: "Bench Operator" },
        written: RELEASE,
        outcome: "started",
        failure: null,
        finishedAt: null,
      });
    });

    it("returns 400 for a version that is not one", async () => {
      await testApp
        .post(startPath())
        .withAuth(userId)
        .send({ tag: "v1.4.0", version: "latest" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    describe("in production", () => {
      beforeEach(() => {
        vi.stubEnv("NODE_ENV", "production");
      });

      afterEach(() => {
        vi.unstubAllEnvs();
      });

      it("returns 400 NO_FIRMWARE_FOR_FAMILY for a family JII publishes no firmware for", async () => {
        const multispeq = await testApp.createIotDevice({
          createdBy: userId,
          deviceType: "multispeq",
        });

        const response: SuperTestResponse<{ data?: unknown }> = await testApp
          .post(startPath(multispeq.id))
          .withAuth(userId)
          .send(RELEASE)
          .expect(StatusCodes.BAD_REQUEST);

        expect(response.body.data).toEqual({
          code: "NO_FIRMWARE_FOR_FAMILY",
          details: { family: "multispeq" },
        });
      });
    });
  });

  describe("finishDeviceFlash", () => {
    it("finishes a started flash as succeeded (200)", async () => {
      const flash = await startFlash();

      const response: SuperTestResponse<FlashAction> = await testApp
        .patch(finishPath(flash.body.id))
        .withAuth(userId)
        .send({ outcome: "succeeded" })
        .expect(StatusCodes.OK);

      expect(response.body.outcome).toBe("succeeded");
      expect(response.body.failure).toBeNull();
      expect(response.body.finishedAt).not.toBeNull();
    });

    it("stores a failure with its step, reason code, values and device message (200)", async () => {
      const flash = await startFlash();

      const response: SuperTestResponse<FlashAction> = await testApp
        .patch(finishPath(flash.body.id))
        .withAuth(userId)
        .send({ outcome: "failed", failure: FAILURE })
        .expect(StatusCodes.OK);

      expect(response.body.outcome).toBe("failed");
      expect(response.body.failure).toEqual(FAILURE);
    });

    it("returns 400 for a failure reported without what stopped it", async () => {
      const flash = await startFlash();

      await testApp
        .patch(finishPath(flash.body.id))
        .withAuth(userId)
        .send({ outcome: "failed" })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 for values that are another code's", async () => {
      const flash = await startFlash();

      await testApp
        .patch(finishPath(flash.body.id))
        .withAuth(userId)
        .send({ outcome: "failed", failure: { ...FAILURE, values: { family: "ambit" } } })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 400 for a value the reason code does not declare", async () => {
      const flash = await startFlash();

      await testApp
        .patch(finishPath(flash.body.id))
        .withAuth(userId)
        .send({
          outcome: "failed",
          failure: { ...FAILURE, values: { ...FAILURE.values, firmware: "1.4.0" } },
        })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("returns 404 for a flash on another device", async () => {
      const flash = await startFlash();
      const other = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });

      await testApp
        .patch(finishPath(flash.body.id, other.id))
        .withAuth(userId)
        .send({ outcome: "succeeded" })
        .expect(StatusCodes.NOT_FOUND);
    });

    describe("in production", () => {
      beforeEach(() => {
        vi.stubEnv("NODE_ENV", "production");
      });

      afterEach(() => {
        vi.unstubAllEnvs();
      });

      it("returns 409 FLASH_ALREADY_FINISHED for a second finish", async () => {
        const flash = await startFlash();
        await testApp
          .patch(finishPath(flash.body.id))
          .withAuth(userId)
          .send({ outcome: "succeeded" })
          .expect(StatusCodes.OK);

        const response: SuperTestResponse<{ data?: unknown }> = await testApp
          .patch(finishPath(flash.body.id))
          .withAuth(userId)
          .send({ outcome: "failed", failure: FAILURE })
          .expect(StatusCodes.CONFLICT);

        expect(response.body.data).toEqual({ code: "FLASH_ALREADY_FINISHED", details: {} });
      });
    });
  });

  describe("credential writes", () => {
    let ambyteId: string;
    let experimentId: string;
    let issuedWriteId: string;

    beforeEach(async () => {
      const ambyte = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambyte" });
      ambyteId = ambyte.id;
      experimentId = (await testApp.createExperiment({ name: "Canopy", userId })).experiment.id;

      const issued = await testApp.module.get(IotDeviceActionRepository).startCredentialsWrite({
        deviceId: ambyteId,
        performedBy: userId,
        written: { thingName: ambyte.thingName, experimentId, certificateId: null },
      });
      assertSuccess(issued);
      issuedWriteId = issued.value.id;
    });

    function startWritePath() {
      return testApp.resolveOrpcPath(contract.iot.startDeviceCredentialsWrite, {
        deviceId: ambyteId,
      });
    }

    function finishWritePath(writeId: string) {
      return testApp.resolveOrpcPath(contract.iot.finishDeviceCredentialsWrite, {
        deviceId: ambyteId,
        writeId,
      });
    }

    async function startWrite(): Promise<SuperTestResponse<CredentialsAction>> {
      return testApp
        .post(startWritePath())
        .withAuth(userId)
        .send({ retriedWriteId: issuedWriteId })
        .expect(StatusCodes.CREATED);
    }

    it("starts a retry's credentials write (201)", async () => {
      const response = await startWrite();

      expect(response.body).toMatchObject({
        deviceId: ambyteId,
        kind: "credentials",
        channel: "bench",
        outcome: "started",
        written: { experimentId },
      });
    });

    it("finishes a write as failed with its reason (200)", async () => {
      const write = await startWrite();
      const failure = {
        step: "check_identity",
        code: "THING_NAME_MISMATCH",
        values: { expected: "ambyte_A", reported: "ambyte_B" },
      };

      const response: SuperTestResponse<CredentialsAction> = await testApp
        .patch(finishWritePath(write.body.id))
        .withAuth(userId)
        .send({ outcome: "failed", failure })
        .expect(StatusCodes.OK);

      expect(response.body.outcome).toBe("failed");
      expect(response.body.failure).toEqual(failure);
    });

    it("returns 400 for a success reported with a failure", async () => {
      const write = await startWrite();

      await testApp
        .patch(finishWritePath(write.body.id))
        .withAuth(userId)
        .send({ outcome: "succeeded", failure: FAILURE })
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("refuses a Can view grantee a credentials write (403)", async () => {
      const viewer = await testApp.createTestUser({ name: "Vera Viewer" });
      await testApp.addResourceGrant({
        resourceType: "device",
        resourceId: ambyteId,
        granteeType: "user",
        granteeId: viewer,
        role: "viewer",
      });
      const write = await startWrite();

      await testApp
        .post(startWritePath())
        .withAuth(viewer)
        .send({ retriedWriteId: issuedWriteId })
        .expect(StatusCodes.FORBIDDEN);
      await testApp
        .patch(finishWritePath(write.body.id))
        .withAuth(viewer)
        .send({ outcome: "succeeded" })
        .expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("listDeviceActions", () => {
    it("lists the device's flashes newest first in the page envelope (200)", async () => {
      const first = await startFlash({ tag: "v1.3.0", version: "1.3.0" });
      const second = await startFlash();

      const response: SuperTestResponse<DeviceActionList> = await testApp
        .get(listPath())
        .query({ kind: "flash" })
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.items.map((action) => action.id)).toEqual([
        second.body.id,
        first.body.id,
      ]);
      expect(response.body).toMatchObject({ page: 1, pageSize: 20, totalCount: 2, totalPages: 1 });
    });

    it("keeps to the kind asked for", async () => {
      await startFlash();

      const response: SuperTestResponse<DeviceActionList> = await testApp
        .get(listPath())
        .query({ kind: "check" })
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.items).toEqual([]);
    });

    it("lists a stored failure whose values no longer fit its code (200)", async () => {
      const values = { serial: "a4cf12aa93b1" };
      await testApp.database.insert(deviceActions).values({
        deviceId,
        kind: "flash",
        channel: "bench",
        performedBy: userId,
        written: RELEASE,
        outcome: "failed",
        failure: { step: "write_app", code: "UNIT_MISMATCH", values },
        finishedAt: new Date(),
      });

      const response: SuperTestResponse<DeviceActionList> = await testApp
        .get(listPath())
        .withAuth(userId)
        .expect(StatusCodes.OK);

      expect(response.body.items[0].failure?.values).toEqual(values);
    });

    it("returns 400 for a kind the record does not keep", async () => {
      await testApp
        .get(listPath())
        .query({ kind: "rollout" })
        .withAuth(userId)
        .expect(StatusCodes.BAD_REQUEST);
    });
  });

  describe("device action access", () => {
    let viewer: string;
    let editor: string;

    beforeEach(async () => {
      viewer = await testApp.createTestUser({ name: "Vera Viewer" });
      editor = await testApp.createTestUser({ name: "Eddie Editor" });
      for (const [granteeId, role] of [
        [viewer, "viewer"],
        [editor, "admin"],
      ] as const) {
        await testApp.addResourceGrant({
          resourceType: "device",
          resourceId: deviceId,
          granteeType: "user",
          granteeId,
          role,
        });
      }
    });

    it("refuses a Can view grantee a flash (403) and starts a Can edit grantee's (201)", async () => {
      await testApp.post(startPath()).withAuth(viewer).send(RELEASE).expect(StatusCodes.FORBIDDEN);
      await testApp.post(startPath()).withAuth(editor).send(RELEASE).expect(StatusCodes.CREATED);
    });

    it("refuses a Can view grantee a finish (403) and finishes for a Can edit grantee (200)", async () => {
      const flash = await startFlash();
      const path = finishPath(flash.body.id);
      const result = { outcome: "succeeded" };

      await testApp.patch(path).withAuth(viewer).send(result).expect(StatusCodes.FORBIDDEN);
      await testApp.patch(path).withAuth(editor).send(result).expect(StatusCodes.OK);
    });

    it("lists the flashes to a Can view grantee who cannot start one (200)", async () => {
      await startFlash();

      const response: SuperTestResponse<DeviceActionList> = await testApp
        .get(listPath())
        .withAuth(viewer)
        .expect(StatusCodes.OK);

      expect(response.body.totalCount).toBe(1);
      await testApp.post(startPath()).withAuth(viewer).send(RELEASE).expect(StatusCodes.FORBIDDEN);
    });

    it("refuses someone with no access to the device the list (403)", async () => {
      const outsider = await testApp.createTestUser({ name: "Otto Outsider" });

      await testApp.get(listPath()).withAuth(outsider).expect(StatusCodes.FORBIDDEN);
    });
  });

  describe("authorization", () => {
    // Only the action the guard asks for catches a route asking for less than its row.
    it.each([
      {
        name: "start a flash",
        action: "manage",
        request: (uid: string) => testApp.post(startPath()).withAuth(uid).send(RELEASE),
      },
      {
        name: "finish a flash",
        action: "manage",
        request: (uid: string) =>
          testApp
            .patch(finishPath("00000000-0000-4000-8000-000000000000"))
            .withAuth(uid)
            .send({ outcome: "succeeded" }),
      },
      {
        name: "list the actions",
        action: "read",
        request: (uid: string) => testApp.get(listPath()).withAuth(uid),
      },
    ])("asks for $action access to $name", async ({ action, request }) => {
      const canSpy = vi
        .spyOn(testApp.module.get(AuthorizationService), "can")
        .mockResolvedValue({ allow: false, reason: "forbidden", organizationId: null });

      await request(userId).expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledWith(userId, {
        resourceType: "device",
        resourceId: deviceId,
        action,
      });
    });
  });
});
