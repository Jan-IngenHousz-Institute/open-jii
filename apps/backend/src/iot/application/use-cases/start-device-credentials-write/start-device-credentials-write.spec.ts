import { StatusCodes } from "http-status-codes";

import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { StartDeviceCredentialsWriteUseCase } from "./start-device-credentials-write";

const THING_NAME = "ambyte_E8:F6:0A:B1:1D:D4";
const CERTIFICATE_ID = "cert-bench";

describe("StartDeviceCredentialsWriteUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: StartDeviceCredentialsWriteUseCase;
  let actions: IotDeviceActionRepository;
  let userId: string;
  let experimentId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(StartDeviceCredentialsWriteUseCase);
    actions = testApp.module.get(IotDeviceActionRepository);
    const { experiment } = await testApp.createExperiment({ name: "Canopy", userId });
    experimentId = experiment.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const benchAmbyte = (certificateId?: string) =>
    testApp.createIotDevice({
      createdBy: userId,
      deviceType: "ambyte",
      thingName: THING_NAME,
      status: "active",
      certificateId,
    });

  const issuedWrite = async (deviceId: string) => {
    const started = await actions.startCredentialsWrite({
      deviceId,
      performedBy: userId,
      written: { thingName: THING_NAME, experimentId, certificateId: CERTIFICATE_ID },
    });
    assertSuccess(started);
    return started.value;
  };

  it("starts a retry with what the write it retries carried", async () => {
    const device = await benchAmbyte(CERTIFICATE_ID);
    const issued = await issuedWrite(device.id);

    const result = await useCase.execute(
      { deviceId: device.id, retriedWriteId: issued.id },
      userId,
    );

    assertSuccess(result);
    expect(result.value.id).not.toBe(issued.id);
    expect(result.value).toMatchObject({
      deviceId: device.id,
      kind: "credentials",
      channel: "bench",
      outcome: "started",
      failure: null,
      finishedAt: null,
      performedBy: { id: userId, name: "Bench Operator" },
      written: { thingName: THING_NAME, experimentId, certificateId: CERTIFICATE_ID },
    });
  });

  it("refuses a retry of a write another device made", async () => {
    const device = await benchAmbyte();
    const other = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambyte" });
    const issued = await issuedWrite(other.id);

    const result = await useCase.execute(
      { deviceId: device.id, retriedWriteId: issued.id },
      userId,
    );

    assertFailure(result);
    expect(result.error.code).toBe("IOT_DEVICE_CREDENTIALS_WRITE_NOT_FOUND");
    expect(result.error.statusCode).toBe(StatusCodes.NOT_FOUND);
  });

  it.each([
    ["replaced", "cert-since"],
    ["revoked", undefined],
  ])(
    "refuses a retry whose certificate was %s after the image was issued, and starts no row",
    async (_case, certificateId) => {
      const device = await benchAmbyte(certificateId);
      const issued = await issuedWrite(device.id);

      const result = await useCase.execute(
        { deviceId: device.id, retriedWriteId: issued.id },
        userId,
      );

      assertFailure(result);
      expect(result.error.statusCode).toBe(StatusCodes.BAD_REQUEST);
      expect(result.error.code).toBe("CREDENTIALS_REPLACED");
      const listed = await actions.findPage(device.id, { page: 1, pageSize: 20 });
      assertSuccess(listed);
      expect(listed.value.items.map(({ id }) => id)).toEqual([issued.id]);
    },
  );

  it("refuses a retry that names no earlier write", async () => {
    const device = await benchAmbyte();

    const result = await useCase.execute(
      { deviceId: device.id, retriedWriteId: "00000000-0000-4000-8000-000000000000" },
      userId,
    );

    assertFailure(result);
    expect(result.error.code).toBe("IOT_DEVICE_CREDENTIALS_WRITE_NOT_FOUND");
  });
});
