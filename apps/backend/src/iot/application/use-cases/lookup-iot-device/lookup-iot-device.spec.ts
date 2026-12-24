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
    expect(result.value).toEqual({ device: null, uncomparable: [] });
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
    expect(result.value).toEqual({ device: null, uncomparable: [] });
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

  describe("an Ambit's address in either byte order", () => {
    const FROM_INFO = "34:85:18:AB:CD:EF";
    const FROM_DUMP = "efcdab188534";

    it.each([
      { registered: FROM_DUMP, asked: FROM_INFO },
      { registered: FROM_INFO, asked: FROM_DUMP },
    ])("finds the unit registered as $registered when it says $asked", async (spelling) => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "ambit",
        serialNumber: spelling.registered,
      });

      const result = await useCase.execute(
        { deviceType: "ambit", serialNumber: spelling.asked },
        userId,
      );

      assertSuccess(result);
      expect(result.value.device?.id).toBe(device.id);
    });

    it("prefers the byte order it was asked in when both are registered", async () => {
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "ambit",
        serialNumber: FROM_DUMP,
      });
      const sameOrder = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "ambit",
        serialNumber: "348518abcdef",
      });

      const result = await useCase.execute(
        { deviceType: "ambit", serialNumber: FROM_INFO },
        userId,
      );

      assertSuccess(result);
      expect(result.value.device?.id).toBe(sameOrder.id);
    });

    it("leaves a MiniPAR's MAC in the order it was registered", async () => {
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "minipar",
        serialNumber: FROM_DUMP,
      });

      const result = await useCase.execute(
        { deviceType: "minipar", serialNumber: FROM_INFO },
        userId,
      );

      assertSuccess(result);
      expect(result.value.device).toBeNull();
    });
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

    it("leaves out a retired MultispeQ", async () => {
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "A0:B1:C2:D3:E4:F5",
        status: "retired",
      });

      const result = await useCase.execute(
        { deviceType: "multispeq", serialNumber: "a0:b1:c2:d3" },
        userId,
      );

      assertSuccess(result);
      expect(result.value).toEqual({ device: null, fits: [] });
    });

    it("still answers a retired MultispeQ asked by its whole address", async () => {
      const retired = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: "multispeq",
        serialNumber: "A0:B1:C2:D3:E4:F5",
        status: "retired",
      });

      const result = await useCase.execute(
        { deviceType: "multispeq", serialNumber: "A0:B1:C2:D3:E4:F5" },
        userId,
      );

      assertSuccess(result);
      expect(result.value.device?.id).toBe(retired.id);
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

  describe.each([
    { family: "minipar", other: "ambit" },
    { family: "ambit", other: "minipar" },
  ] as const)("a $family whose MAC matches no device", ({ family, other }) => {
    it("answers the visible ones registered under a typed serial, and no device", async () => {
      const labId = await testApp.createOrganization();
      await testApp.addOrganizationMember(labId, userId);
      const typed = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: family,
        serialNumber: "LAB-0042",
        organizationId: labId,
      });
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: family,
        serialNumber: "A4:CF:12:6B:3E:99",
      });
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: other,
        serialNumber: "LAB-0007",
      });
      const outsiderId = await testApp.createTestUser({ name: "Outsider" });
      await testApp.createIotDevice({
        createdBy: outsiderId,
        deviceType: family,
        serialNumber: "LAB-0043",
        organizationId: await testApp.createOrganization(),
      });

      const result = await useCase.execute(
        { deviceType: family, serialNumber: "A4:CF:12:6B:3E:01" },
        userId,
      );

      assertSuccess(result);
      expect(result.value.device).toBeNull();
      expect(result.value.uncomparable?.map((device) => device.id)).toEqual([typed.id]);
    });

    it("leaves out a retired one under a typed serial", async () => {
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: family,
        serialNumber: "LAB-0042",
        status: "retired",
      });

      const result = await useCase.execute(
        { deviceType: family, serialNumber: "A4:CF:12:6B:3E:01" },
        userId,
      );

      assertSuccess(result);
      expect(result.value).toEqual({ device: null, uncomparable: [] });
    });

    it("answers a whole MAC that matches with the device alone", async () => {
      const device = await testApp.createIotDevice({
        createdBy: userId,
        deviceType: family,
        serialNumber: "A4:CF:12:6B:3E:01",
      });
      await testApp.createIotDevice({
        createdBy: userId,
        deviceType: family,
        serialNumber: "LAB-0042",
      });

      const result = await useCase.execute(
        { deviceType: family, serialNumber: "a4cf126b3e01" },
        userId,
      );

      assertSuccess(result);
      expect(result.value.device?.id).toBe(device.id);
      expect(result.value.uncomparable).toBeUndefined();
    });
  });

  // A group's bench offers no Register while a unit may be such a device, so for an Ambyte one
  // typed serial would keep every new one from being registered there.
  it("answers an Ambyte that matches no device with nothing more", async () => {
    await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "ambyte",
      serialNumber: "LAB-0042",
    });

    const result = await useCase.execute(
      { deviceType: "ambyte", serialNumber: "34:85:18:AB:CD:EF" },
      userId,
    );

    assertSuccess(result);
    expect(result.value).toEqual({ device: null });
  });
});
