import { faker } from "@faker-js/faker";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import { AppError, assertSuccess, failure } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { makeAwsUnreachable } from "../../../../test/unreachable-aws";
import { IotDeviceGroupRepository } from "../../../core/repositories/iot-device-group.repository";
import { CreateIotDeviceGroupUseCase } from "../create-iot-device-group/create-iot-device-group";
import { RegisterIotDeviceUseCase } from "../register-iot-device/register-iot-device";
import { BulkRegisterIotDevicesUseCase } from "./bulk-register-iot-devices";

describe("BulkRegisterIotDevicesUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: BulkRegisterIotDevicesUseCase;
  let registerDevice: RegisterIotDeviceUseCase;
  let createGroup: CreateIotDeviceGroupUseCase;
  let groupRepository: IotDeviceGroupRepository;
  let awsAdapter: AwsAdapter;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Batch Owner" });
    useCase = testApp.module.get(BulkRegisterIotDevicesUseCase);
    registerDevice = testApp.module.get(RegisterIotDeviceUseCase);
    createGroup = testApp.module.get(CreateIotDeviceGroupUseCase);
    groupRepository = testApp.module.get(IotDeviceGroupRepository);
    awsAdapter = testApp.module.get(AwsAdapter);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("continues past a duplicate serial", async () => {
    const duplicate = "AA:00:00:00:00:01";
    const fresh = "AA:00:00:00:00:02";
    await registerDevice.execute({ serialNumber: duplicate, deviceType: "ambyte" }, userId);

    const result = await useCase.execute(
      {
        devices: [{ serialNumber: duplicate }, { serialNumber: fresh }],
        deviceType: "ambyte",
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.devices[0].device).toBeNull();
    expect(result.value.devices[0].error).toContain("already registered");
    expect(result.value.devices[0].reason).toEqual({
      code: "SERIAL_ALREADY_REGISTERED",
      details: { serialNumber: duplicate },
    });
    expect(result.value.devices[1].device?.serialNumber).toBe(fresh);
    expect(result.value.devices[1].error).toBeNull();
  });

  it("registers every serial under the thing name it will have, creating no thing", async () => {
    const awsCalls = makeAwsUnreachable(awsAdapter);

    const result = await useCase.execute(
      {
        devices: [{ serialNumber: "AB:00:00:00:00:01" }, { serialNumber: "AB:00:00:00:00:02" }],
        deviceType: "ambyte",
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.devices.map((row) => row.device?.thingName)).toEqual([
      "ambyte_AB:00:00:00:00:01",
      "ambyte_AB:00:00:00:00:02",
    ]);
    expect(result.value.devices.map((row) => row.device?.thingArn)).toEqual([null, null]);
    for (const call of awsCalls) {
      expect(call).not.toHaveBeenCalled();
    }
  });

  it("carries SERIAL_IN_OTHER_ORGANIZATION on the row of a serial another organization holds", async () => {
    const held = "AC:00:00:00:00:01";
    const otherId = await testApp.createTestUser({ name: "Other Lab Owner" });
    await testApp.createIotDevice({ createdBy: otherId, serialNumber: held });

    const result = await useCase.execute(
      {
        devices: [{ serialNumber: held }, { serialNumber: "AC:00:00:00:00:02" }],
        deviceType: "ambyte",
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.devices[0].device).toBeNull();
    expect(result.value.devices[0].error).toContain("another organization");
    expect(result.value.devices[0].reason).toEqual({
      code: "SERIAL_IN_OTHER_ORGANIZATION",
      details: { serialNumber: held },
    });
    expect(result.value.devices[1].reason).toBeNull();
  });

  it("refuses another spelling of a held serial, in the same organization or another", async () => {
    await registerDevice.execute(
      { serialNumber: "AD:00:00:00:00:01", deviceType: "ambyte" },
      userId,
    );
    const otherId = await testApp.createTestUser({ name: "Other Lab Owner" });
    await testApp.createIotDevice({ createdBy: otherId, serialNumber: "AD:00:00:00:00:02" });

    const result = await useCase.execute(
      {
        devices: [{ serialNumber: "ad0000000001" }, { serialNumber: "ad-00-00-00-00-02" }],
        deviceType: "ambyte",
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.devices.map((row) => row.device)).toEqual([null, null]);
    expect(result.value.devices[0].reason).toEqual({
      code: "SERIAL_ALREADY_REGISTERED",
      details: { serialNumber: "ad0000000001" },
    });
    expect(result.value.devices[1].reason).toEqual({
      code: "SERIAL_IN_OTHER_ORGANIZATION",
      details: { serialNumber: "ad-00-00-00-00-02" },
    });
  });

  it("creates a group around the batch when given a group name", async () => {
    const result = await useCase.execute(
      {
        devices: [{ serialNumber: "BB:00:00:00:00:01" }, { serialNumber: "BB:00:00:00:00:02" }],
        deviceType: "ambyte",
        group: { name: "Fresh batch" },
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.groupError).toBeNull();
    const groupId = result.value.groupId;
    if (groupId === null) {
      throw new Error("Expected a group to be created");
    }
    const group = await groupRepository.findById(groupId);
    assertSuccess(group);
    expect(group.value?.name).toBe("Fresh batch");
    expect(group.value?.memberCount).toBe(2);
  });

  it("reports a group error for a missing groupId while devices still register", async () => {
    const result = await useCase.execute(
      {
        devices: [{ serialNumber: "CC:00:00:00:00:01" }],
        deviceType: "ambyte",
        group: { groupId: faker.string.uuid() },
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.devices[0].device).not.toBeNull();
    expect(result.value.groupId).toBeNull();
    expect(result.value.groupError).toBe("Device group not found");
  });

  it("adds the batch to an existing group", async () => {
    const created = await createGroup.execute({ name: "Existing" }, userId);
    assertSuccess(created);

    const result = await useCase.execute(
      {
        devices: [{ serialNumber: "DD:00:00:00:00:01" }],
        deviceType: "ambyte",
        group: { groupId: created.value.id },
      },
      userId,
    );

    assertSuccess(result);
    expect(result.value.groupId).toBe(created.value.id);
    expect(result.value.groupError).toBeNull();
    const group = await groupRepository.findById(created.value.id);
    assertSuccess(group);
    expect(group.value?.memberCount).toBe(1);
  });

  it("reports when nothing registered, so the group is never touched", async () => {
    await registerDevice.execute({ serialNumber: "S-1", deviceType: "ambyte" }, userId);

    const result = await useCase.execute(
      { devices: [{ serialNumber: "S-1" }], deviceType: "ambyte", group: { name: "Never made" } },
      userId,
    );

    assertSuccess(result);
    expect(result.value.devices[0].device).toBeNull();
    expect(result.value.groupId).toBeNull();
    expect(result.value.groupError).toBe("No devices were registered, so no group was touched");
  });

  it("surfaces a group-creation failure as groupError, keeping the registrations", async () => {
    vi.spyOn(groupRepository, "create").mockResolvedValue(failure(AppError.internal("boom")));

    const result = await useCase.execute(
      { devices: [{ serialNumber: "S-1" }], deviceType: "ambyte", group: { name: "Doomed" } },
      userId,
    );

    assertSuccess(result);
    expect(result.value.devices[0].device).not.toBeNull();
    expect(result.value.groupId).toBeNull();
    expect(result.value.groupError).toBe("boom");
  });

  it("surfaces a membership-insert failure as groupError, keeping the registrations", async () => {
    vi.spyOn(groupRepository, "addMembers").mockResolvedValue(failure(AppError.internal("boom")));

    const result = await useCase.execute(
      { devices: [{ serialNumber: "S-1" }], deviceType: "ambyte", group: { name: "Half made" } },
      userId,
    );

    assertSuccess(result);
    expect(result.value.devices[0].device).not.toBeNull();
    expect(result.value.groupId).toBeNull();
    expect(result.value.groupError).toBe("boom");
  });
});
