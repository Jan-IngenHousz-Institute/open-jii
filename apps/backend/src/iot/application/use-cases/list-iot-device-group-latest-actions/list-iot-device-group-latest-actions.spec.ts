import { faker } from "@faker-js/faker";

import { deviceActions, experimentDevices, resourceGrants } from "@repo/database";

import { AuthorizationService } from "../../../../authorization/authorization.service";
import { assertSuccess } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { IotDeviceGroupRepository } from "../../../core/repositories/iot-device-group.repository";
import { CreateIotDeviceGroupUseCase } from "../create-iot-device-group/create-iot-device-group";
import { ListIotDeviceGroupLatestActionsUseCase } from "./list-iot-device-group-latest-actions";

type StoredAction = typeof deviceActions.$inferInsert;

describe("ListIotDeviceGroupLatestActionsUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ListIotDeviceGroupLatestActionsUseCase;
  let groupRepository: IotDeviceGroupRepository;
  let ownerId: string;
  let groupId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    ownerId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(ListIotDeviceGroupLatestActionsUseCase);
    groupRepository = testApp.module.get(IotDeviceGroupRepository);

    const created = await testApp.module
      .get(CreateIotDeviceGroupUseCase)
      .execute({ name: "Bench" }, ownerId);
    assertSuccess(created);
    groupId = created.value.id;
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function recordFlash(
    deviceId: string,
    version: string,
    startedAt: string,
    overrides: Partial<StoredAction> = {},
  ) {
    await testApp.database.insert(deviceActions).values({
      deviceId,
      kind: "flash",
      channel: "bench",
      performedBy: ownerId,
      written: { tag: `v${version}`, version },
      startedAt: new Date(startedAt),
      ...overrides,
    });
  }

  async function recordCredentialsWrite(deviceId: string, startedAt: string) {
    await testApp.database.insert(deviceActions).values({
      deviceId,
      kind: "credentials",
      channel: "bench",
      performedBy: ownerId,
      written: { thingName: "ambyte_1", experimentId: faker.string.uuid(), certificateId: null },
      startedAt: new Date(startedAt),
    });
  }

  async function addMember(name: string) {
    const device = await testApp.createIotDevice({ createdBy: ownerId, name });
    await groupRepository.addMembers(groupId, [device.id], ownerId);
    return device.id;
  }

  async function latestFor(userId: string) {
    const result = await useCase.execute(groupId, userId);
    assertSuccess(result);
    return new Map(result.value.map((action) => [action.deviceId, action]));
  }

  it("gives each member's latest action of any kind, with only what a list of them shows", async () => {
    const failure = { step: "write", code: "FLASH_WRITE_FAILED", values: {} };
    const flashed = await addMember("Flashed");
    await recordCredentialsWrite(flashed, "2026-12-01T10:00:00Z");
    await recordFlash(flashed, "1.3.0", "2026-12-02T10:00:00Z");
    await recordFlash(flashed, "1.4.0", "2026-12-03T10:00:00Z", {
      outcome: "failed",
      failure,
      finishedAt: new Date("2026-12-03T10:01:00Z"),
    });
    const written = await addMember("Written");
    await recordFlash(written, "1.4.0", "2026-12-01T10:00:00Z");
    await recordCredentialsWrite(written, "2026-12-02T10:00:00Z");
    await addMember("Untouched");

    const latest = await latestFor(ownerId);

    expect(latest).toEqual(
      new Map([
        [
          flashed,
          {
            deviceId: flashed,
            kind: "flash",
            written: { version: "1.4.0" },
            outcome: "failed",
            failure,
            startedAt: new Date("2026-12-03T10:00:00Z"),
          },
        ],
        [
          written,
          {
            deviceId: written,
            kind: "credentials",
            outcome: "started",
            failure: null,
            startedAt: new Date("2026-12-02T10:00:00Z"),
          },
        ],
      ]),
    );
  });

  it("keeps to the members of the group asked for", async () => {
    const outside = await testApp.createIotDevice({ createdBy: ownerId });
    await recordFlash(outside.id, "1.4.0", "2026-12-03T10:00:00Z");

    expect(await latestFor(ownerId)).toEqual(new Map());
  });

  it("has an entry for exactly the devices the person may read, on every path to one", async () => {
    const readerId = await testApp.createTestUser({ name: "Reader" });
    const lab = await testApp.createOrganization();
    await testApp.addOrganizationMember(lab, readerId);
    const team = await testApp.createTeam(lab);
    await testApp.addTeamMember(team, readerId);

    const { experiment: shared } = await testApp.createExperiment({
      name: "Shared",
      userId: ownerId,
    });
    await testApp.addExperimentCollaborator(shared.id, readerId);
    const { experiment: open } = await testApp.createExperiment({
      name: "Open",
      userId: ownerId,
      visibility: "public",
    });
    const { experiment: closed } = await testApp.createExperiment({
      name: "Closed",
      userId: ownerId,
    });

    const device = async (
      overrides: Partial<Parameters<typeof testApp.createIotDevice>[0]> = {},
    ) => {
      const created = await testApp.createIotDevice({ createdBy: ownerId, ...overrides });
      await groupRepository.addMembers(groupId, [created.id], ownerId);
      await recordFlash(created.id, "1.4.0", "2026-12-03T10:00:00Z");
      return created.id;
    };
    const bind = (deviceId: string, experimentId: string) =>
      testApp.database
        .insert(experimentDevices)
        .values({ experimentId, deviceId, addedBy: ownerId });

    const devices = {
      ofTheirOrganization: await device({ organizationId: lab }),
      grantedToThem: await device(),
      grantedToTheirTeam: await device(),
      grantedToTheirOrganization: await device(),
      grantedAnUnknownRole: await device(),
      boundToTheirExperiment: await device(),
      boundToAPublicExperiment: await device(),
      boundToAClosedExperiment: await device(),
      public: await device({ visibility: "public" }),
      registeredByThemElsewhere: await device({
        createdBy: readerId,
        organizationId: await testApp.createOrganization(),
      }),
      private: await device(),
    };
    const grant = { resourceType: "device" as const, role: "viewer" };
    await testApp.database.insert(resourceGrants).values([
      { ...grant, resourceId: devices.grantedToThem, granteeType: "user", granteeId: readerId },
      { ...grant, resourceId: devices.grantedToTheirTeam, granteeType: "team", granteeId: team },
      {
        ...grant,
        resourceId: devices.grantedToTheirOrganization,
        granteeType: "organization",
        granteeId: lab,
      },
      {
        ...grant,
        resourceId: devices.grantedAnUnknownRole,
        granteeType: "user",
        granteeId: readerId,
        role: "member",
      },
    ]);
    await bind(devices.boundToTheirExperiment, shared.id);
    await bind(devices.boundToAPublicExperiment, open.id);
    await bind(devices.boundToAClosedExperiment, closed.id);

    const latest = await latestFor(readerId);
    const listed = Object.entries(devices).filter(([, deviceId]) => latest.has(deviceId));

    expect(listed.map(([path]) => path)).toEqual([
      "ofTheirOrganization",
      "grantedToThem",
      "grantedToTheirTeam",
      "grantedToTheirOrganization",
      "boundToTheirExperiment",
      "public",
    ]);
    const authorization = testApp.module.get(AuthorizationService);
    for (const deviceId of Object.values(devices)) {
      const decision = await authorization.can(readerId, {
        resourceType: "device",
        resourceId: deviceId,
        action: "read",
      });
      expect(latest.has(deviceId)).toBe(decision.allow);
    }
  });
});
