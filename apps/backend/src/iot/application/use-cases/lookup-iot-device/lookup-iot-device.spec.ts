import { assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { LookupIotDeviceUseCase } from "./lookup-iot-device";

describe("LookupIotDeviceUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: LookupIotDeviceUseCase;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(LookupIotDeviceUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("finds a device by family and serial, ignoring separators and case", async () => {
    const device = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "minipar",
      serialNumber: "A4:CF:12:AA:93:B0",
    });

    const result = await useCase.execute(
      { deviceType: "minipar", serialNumber: "a4-cf-12-aa-93-b0" },
      userId,
    );

    assertSuccess(result);
    expect(result.value?.id).toBe(device.id);
  });

  it("finds none for a device the caller cannot see", async () => {
    const otherId = await testApp.createTestUser({ name: "Other" });
    await testApp.createIotDevice({
      createdBy: otherId,
      deviceType: "minipar",
      serialNumber: "A4:CF:12:AA:93:B0",
    });

    const result = await useCase.execute(
      { deviceType: "minipar", serialNumber: "A4:CF:12:AA:93:B0" },
      userId,
    );

    assertSuccess(result);
    expect(result.value).toBeNull();
  });

  it("finds none for the same serial in another family", async () => {
    await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "ambit",
      serialNumber: "A4:CF:12:AA:93:B0",
    });

    const result = await useCase.execute(
      { deviceType: "minipar", serialNumber: "A4:CF:12:AA:93:B0" },
      userId,
    );

    assertSuccess(result);
    expect(result.value).toBeNull();
  });

  it("prefers the exact serial, then the oldest, when two devices normalize alike", async () => {
    const oldest = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "minipar",
      serialNumber: "a4cf12aa93b0",
    });
    const exact = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "minipar",
      serialNumber: "A4:CF:12:AA:93:B0",
    });

    const exactMatch = await useCase.execute(
      { deviceType: "minipar", serialNumber: "A4:CF:12:AA:93:B0" },
      userId,
    );
    const neither = await useCase.execute(
      { deviceType: "minipar", serialNumber: "A4-CF-12-AA-93-B0" },
      userId,
    );

    assertSuccess(exactMatch);
    assertSuccess(neither);
    expect(exactMatch.value?.id).toBe(exact.id);
    expect(neither.value?.id).toBe(oldest.id);
  });
});
