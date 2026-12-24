import { faker } from "@faker-js/faker";

import { and, deviceGroupMembers, eq } from "@repo/database";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { zCredentialsWrite } from "../../../core/models/iot-device-action.model";
import { ExperimentDeviceRepository } from "../../../core/repositories/experiment-device.repository";
import { IotDeviceActionRepository } from "../../../core/repositories/iot-device-action.repository";
import { IotDeviceGroupRepository } from "../../../core/repositories/iot-device-group.repository";
import { CreateIotDeviceGroupUseCase } from "../create-iot-device-group/create-iot-device-group";
import { ListIotDeviceGroupMembersUseCase } from "./list-iot-device-group-members";

describe("ListIotDeviceGroupMembersUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ListIotDeviceGroupMembersUseCase;
  let createGroup: CreateIotDeviceGroupUseCase;
  let groupRepository: IotDeviceGroupRepository;
  let awsAdapter: AwsAdapter;
  let userId: string;
  let groupId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Roster Reader" });
    useCase = testApp.module.get(ListIotDeviceGroupMembersUseCase);
    createGroup = testApp.module.get(CreateIotDeviceGroupUseCase);
    groupRepository = testApp.module.get(IotDeviceGroupRepository);
    awsAdapter = testApp.module.get(AwsAdapter);

    const created = await createGroup.execute({ name: "Roster" }, userId);
    assertSuccess(created);
    groupId = created.value.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  it("returns the shallow roster ordered newest-first", async () => {
    const first = await testApp.createIotDevice({ createdBy: userId, name: "First" });
    const second = await testApp.createIotDevice({ createdBy: userId, name: "Second" });
    await groupRepository.addMembers(groupId, [first.id], userId);
    // Backdate the first membership so the ordering assertion is deterministic.
    await testApp.database
      .update(deviceGroupMembers)
      .set({ createdAt: new Date(Date.now() - 60_000) })
      .where(
        and(eq(deviceGroupMembers.groupId, groupId), eq(deviceGroupMembers.deviceId, first.id)),
      );
    await groupRepository.addMembers(groupId, [second.id], userId);

    const result = await useCase.execute(groupId);

    assertSuccess(result);
    expect(result.value.map((member) => member.deviceId)).toEqual([second.id, first.id]);
    expect(result.value[0].name).toBe("Second");
    expect(result.value[0].serialNumber).toBe(second.serialNumber);
    expect(result.value[0].status).toBe("registered");
  });

  it("carries the last-seen through, so an offline member is not read as never connected", async () => {
    const member = await testApp.createIotDevice({ createdBy: userId, name: "Seen" });
    await groupRepository.addMembers(groupId, [member.id], userId);
    vi.spyOn(awsAdapter, "searchThingsConnectivity").mockResolvedValue(
      success(
        new Map([
          [
            member.thingName,
            {
              thingName: member.thingName,
              connected: false,
              lastSeenAt: "2026-09-01T10:00:00.000Z",
            },
          ],
        ]),
      ),
    );

    const result = await useCase.execute(groupId);

    assertSuccess(result);
    expect(result.value[0].connected).toBe(false);
    expect(result.value[0].lastSeenAt).toBe("2026-09-01T10:00:00.000Z");
  });

  it("returns an empty array for a memberless group", async () => {
    const result = await useCase.execute(groupId);

    assertSuccess(result);
    expect(result.value).toEqual([]);
  });

  it("marks only the members whose latest credentials write has not reached their unit, in one read", async () => {
    const actions = testApp.module.get(IotDeviceActionRepository);
    const findNotOnUnit = vi.spyOn(actions, "findCredentialsNotOnUnit");
    const benchAmbyte = (name: string) =>
      testApp.createIotDevice({
        createdBy: userId,
        name,
        deviceType: "ambyte",
        status: "active",
        certificateId: `cert-${name}`,
      });
    const startWrite = async (deviceId: string, certificateId: string) => {
      const started = await actions.startCredentialsWrite({
        deviceId,
        performedBy: userId,
        written: { thingName: "ambyte_1", experimentId: faker.string.uuid(), certificateId },
      });
      assertSuccess(started);
      return started.value.id;
    };

    const failed = await benchAmbyte("failed");
    const written = await benchAmbyte("written");
    const untouched = await benchAmbyte("untouched");
    await groupRepository.addMembers(groupId, [failed.id, written.id, untouched.id], userId);

    const failedWrite = await startWrite(failed.id, "cert-failed");
    assertSuccess(
      await actions.finish(
        failedWrite,
        { outcome: "failed", failure: { step: "write", code: "FLASH_WRITE_FAILED", values: {} } },
        zCredentialsWrite,
      ),
    );
    const succeededWrite = await startWrite(written.id, "cert-written");
    assertSuccess(
      await actions.finish(
        succeededWrite,
        { outcome: "succeeded", failure: null },
        zCredentialsWrite,
      ),
    );

    const result = await useCase.execute(groupId);

    assertSuccess(result);
    const marks = new Map(
      result.value.map((member) => [member.deviceId, member.credentialsNotOnUnit]),
    );
    expect(marks).toEqual(
      new Map([
        [failed.id, true],
        [written.id, false],
        [untouched.id, false],
      ]),
    );
    expect(findNotOnUnit).toHaveBeenCalledTimes(1);
  });

  it("fails when the credentials marks cannot be read", async () => {
    const member = await testApp.createIotDevice({ createdBy: userId, name: "Marked" });
    await groupRepository.addMembers(groupId, [member.id], userId);
    vi.spyOn(
      testApp.module.get(IotDeviceActionRepository),
      "findCredentialsNotOnUnit",
    ).mockResolvedValueOnce(failure(AppError.internal("db down")));

    assertFailure(await useCase.execute(groupId));
  });

  it("fails when the binding count cannot be read, rather than listing every member as provisioned", async () => {
    const member = await testApp.createIotDevice({ createdBy: userId, name: "Counted" });
    await groupRepository.addMembers(groupId, [member.id], userId);
    vi.spyOn(
      testApp.module.get(ExperimentDeviceRepository),
      "countByDevices",
    ).mockResolvedValueOnce(failure(AppError.internal("db down")));

    assertFailure(await useCase.execute(groupId));
  });
});
