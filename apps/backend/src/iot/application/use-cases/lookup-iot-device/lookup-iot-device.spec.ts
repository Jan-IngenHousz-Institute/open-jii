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
    expect(result.value.device?.id).toBe(device.id);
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
    expect(result.value).toEqual({ device: null });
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
    expect(result.value).toEqual({ device: null });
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
    expect(exactMatch.value.device?.id).toBe(exact.id);
    expect(neither.value.device?.id).toBe(oldest.id);
  });

  describe("a MultispeQ asked by the four bytes it reports over USB", () => {
    it("answers the MultispeQs whose address holds them at either end, and no device", async () => {
      const first = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "A0:B1:C2:D3:E4:F5",
      });
      const last = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "11:22:a0:b1:c2:d3",
      });
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "11:A0:B1:C2:D3:22",
      });

      const result = await useCase.execute(
        { deviceType: "multispeq", serialNumber: "A0B1C2D3" },
        userId,
      );

      assertSuccess(result);
      expect(result.value.device).toBeNull();
      expect(result.value.fits?.map((device) => device.id)).toEqual([first.id, last.id]);
    });

    it("answers no fit for a MultispeQ the caller cannot see", async () => {
      const outsiderId = await testApp.createTestUser({ name: "Outsider" });
      const outsidersOrganization = await testApp.createOrganization();
      await testApp.createIotDevice({
        createdBy: outsiderId,
        deviceType: "multispeq",
        serialNumber: "A0:B1:C2:D3:E4:F5",
        organizationId: outsidersOrganization,
      });

      const result = await useCase.execute(
        { deviceType: "multispeq", serialNumber: "a0:b1:c2:d3" },
        userId,
      );

      assertSuccess(result);
      expect(result.value).toEqual({ device: null, fits: [] });
    });

    it("still answers a whole address with the device alone", async () => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "A0:B1:C2:D3:E4:F5",
      });

      const result = await useCase.execute(
        { deviceType: "multispeq", serialNumber: "a0b1c2d3e4f5" },
        userId,
      );

      assertSuccess(result);
      expect(result.value.device?.id).toBe(device.id);
      expect(result.value.fits).toBeUndefined();
    });
  });
});
