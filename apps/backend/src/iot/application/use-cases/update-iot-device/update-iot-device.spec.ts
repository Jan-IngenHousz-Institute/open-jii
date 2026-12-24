import { faker } from "@faker-js/faker";

import { AppError, assertFailure, assertSuccess, failure } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotDeviceRepository } from "../../../core/repositories/iot-device.repository";
import { UpdateIotDeviceUseCase } from "./update-iot-device";

describe("UpdateIotDeviceUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: UpdateIotDeviceUseCase;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Device Owner" });
    useCase = testApp.module.get(UpdateIotDeviceUseCase);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("renames a device", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, name: "Ambit Logger 01" });

    const result = await useCase.execute(device.id, { name: "Ambit 01" }, userId);

    assertSuccess(result);
    expect(result.value.id).toBe(device.id);
    expect(result.value.name).toBe("Ambit 01");
  });

  it("names a device registered without one", async () => {
    const device = await testApp.createIotDevice({ createdBy: userId, name: null });

    const result = await useCase.execute(device.id, { name: "Bench-7" }, userId);

    assertSuccess(result);
    expect(result.value.name).toBe("Bench-7");
  });

  it("returns 404 for a random uuid", async () => {
    const result = await useCase.execute(faker.string.uuid(), { name: "Ghost" }, userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(404);
  });

  it("propagates a repository failure", async () => {
    const repo = testApp.module.get(IotDeviceRepository);
    vi.spyOn(repo, "rename").mockResolvedValue(failure(AppError.internal("boom")));

    const result = await useCase.execute(faker.string.uuid(), { name: "x" }, userId);

    assertFailure(result);
    expect(result.error.statusCode).toBe(500);
  });
});
