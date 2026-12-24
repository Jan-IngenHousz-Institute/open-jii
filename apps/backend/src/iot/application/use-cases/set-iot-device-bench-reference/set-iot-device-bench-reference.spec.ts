import { assertFailure, assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { SetIotDeviceBenchReferenceUseCase } from "./set-iot-device-bench-reference";

describe("SetIotDeviceBenchReferenceUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: SetIotDeviceBenchReferenceUseCase;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    useCase = testApp.module.get(SetIotDeviceBenchReferenceUseCase);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("marks a device with who set the mark and when", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });

    const result = await useCase.execute(device.id, userId, true);

    assertSuccess(result);
    expect(result.value.benchReferenceBy).toBe(userId);
    expect(result.value.benchReferenceAt).toBeInstanceOf(Date);
  });

  it("keeps the first mark when a marked device is marked again", async () => {
    const markerId = await testApp.createTestUser({ name: "Marker" });
    const device = await testApp.createIotDevice({ createdBy: userId, benchReferenceBy: markerId });

    const result = await useCase.execute(device.id, userId, true);

    assertSuccess(result);
    expect(result.value.benchReferenceBy).toBe(markerId);
    expect(result.value.benchReferenceAt).toEqual(device.benchReferenceAt);
  });

  it("removes the mark", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, benchReferenceBy: userId });

    const result = await useCase.execute(device.id, userId, false);

    assertSuccess(result);
    expect(result.value.benchReferenceAt).toBeNull();
    expect(result.value.benchReferenceBy).toBeNull();
  });

  it("returns an unmarked device as it is when asked to remove a mark", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId });

    const result = await useCase.execute(device.id, userId, false);

    assertSuccess(result);
    expect(result.value.benchReferenceAt).toBeNull();
  });

  it("refuses a phone, which cannot be calibrated", async () => {
    const phone = await testApp.createIotDevice({ createdBy: userId, deviceType: "mobile" });

    const result = await useCase.execute(phone.id, userId, true);

    assertFailure(result);
    expect(result.error.statusCode).toBe(400);
    expect(result.error.code).toBe("BAD_REQUEST");
  });

  it("fails for a device that does not exist", async () => {
    const result = await useCase.execute("00000000-0000-0000-0000-000000000000", userId, true);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });
});
