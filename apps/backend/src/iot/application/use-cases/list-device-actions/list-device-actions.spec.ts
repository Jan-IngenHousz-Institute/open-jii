import { deviceActions, eq } from "@repo/database";

import { AwsAdapter } from "../../../../common/modules/aws/aws.adapter";
import { assertSuccess, success } from "../../../../common/utils/fp-utils";
import { TestHarness } from "../../../../test/test-harness";
import { UserRepository } from "../../../../users/core/repositories/user.repository";
import { DeleteIotDeviceUseCase } from "../delete-iot-device/delete-iot-device";
import { ListDeviceActionsUseCase } from "./list-device-actions";

describe("ListDeviceActionsUseCase", () => {
  const testApp = TestHarness.App;
  let useCase: ListDeviceActionsUseCase;
  let userId: string;
  let deviceId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Bench Operator" });
    useCase = testApp.module.get(ListDeviceActionsUseCase);
    deviceId = (await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" })).id;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  async function recordFlash(
    tag: string,
    startedAt: string,
    { onDevice = deviceId, by = userId }: { onDevice?: string; by?: string } = {},
  ) {
    await testApp.database.insert(deviceActions).values({
      deviceId: onDevice,
      kind: "flash",
      channel: "bench",
      performedBy: by,
      written: { tag, version: tag.slice(1) },
      startedAt: new Date(startedAt),
    });
  }

  it("lists the device's flashes newest first", async () => {
    await recordFlash("v1.2.0", "2026-12-01T10:00:00Z");
    await recordFlash("v1.4.0", "2026-12-03T10:00:00Z");
    await recordFlash("v1.3.0", "2026-12-02T10:00:00Z");

    const result = await useCase.execute(deviceId, { kind: "flash", page: 1, pageSize: 20 });

    assertSuccess(result);
    expect(result.value.totalCount).toBe(3);
    expect(
      result.value.items.map((action) => action.kind === "flash" && action.written.tag),
    ).toEqual(["v1.4.0", "v1.3.0", "v1.2.0"]);
  });

  it("keeps to the kind asked for", async () => {
    await recordFlash("v1.4.0", "2026-12-03T10:00:00Z");

    const result = await useCase.execute(deviceId, { kind: "credentials", page: 1, pageSize: 20 });

    assertSuccess(result);
    expect(result.value).toEqual({ items: [], totalCount: 0 });
  });

  it("keeps to the device asked for", async () => {
    const other = await testApp.createIotDevice({ createdBy: userId, deviceType: "ambit" });
    await recordFlash("v1.4.0", "2026-12-03T10:00:00Z", { onDevice: other.id });

    const result = await useCase.execute(deviceId, { kind: "flash", page: 1, pageSize: 20 });

    assertSuccess(result);
    expect(result.value.totalCount).toBe(0);
  });

  it("pages the rows and counts them all", async () => {
    await recordFlash("v1.2.0", "2026-12-01T10:00:00Z");
    await recordFlash("v1.3.0", "2026-12-02T10:00:00Z");
    await recordFlash("v1.4.0", "2026-12-03T10:00:00Z");

    const result = await useCase.execute(deviceId, { kind: "flash", page: 2, pageSize: 2 });

    assertSuccess(result);
    expect(result.value.totalCount).toBe(3);
    expect(
      result.value.items.map((action) => action.kind === "flash" && action.written.tag),
    ).toEqual(["v1.2.0"]);
  });

  it("keeps a deleted person's flash and loses their name", async () => {
    const operator = await testApp.createTestUser({ name: "Olga Operator" });
    await recordFlash("v1.4.0", "2026-12-03T10:00:00Z", { by: operator });
    await testApp.database.transaction((tx) =>
      testApp.module.get(UserRepository).delete(tx, operator),
    );

    const result = await useCase.execute(deviceId, { kind: "flash", page: 1, pageSize: 20 });

    assertSuccess(result);
    expect(result.value.items).toHaveLength(1);
    expect(result.value.items[0].performedBy.id).toBe(operator);
    expect(result.value.items[0].performedBy.name).not.toContain("Olga");
  });

  it("loses a device's flashes when the device is deleted", async () => {
    const awsAdapter = testApp.module.get(AwsAdapter);
    vi.spyOn(awsAdapter, "deleteThing").mockResolvedValue(success(undefined));
    vi.spyOn(awsAdapter, "listThingPrincipals").mockResolvedValue(success([]));
    await recordFlash("v1.4.0", "2026-12-03T10:00:00Z");

    const deleted = await testApp.module.get(DeleteIotDeviceUseCase).execute(deviceId, userId);

    assertSuccess(deleted);
    const rows = await testApp.database
      .select()
      .from(deviceActions)
      .where(eq(deviceActions.deviceId, deviceId));
    expect(rows).toHaveLength(0);
  });
});
