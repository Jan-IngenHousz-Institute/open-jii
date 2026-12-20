import { StatusCodes } from "http-status-codes";

import { FEATURE_FLAGS } from "@repo/analytics";
import { contract } from "@repo/api/contract";
import type { TransferableResourceType } from "@repo/api/domains/sharing/transfer-org/sharing-transfer-org.schema";
import { eq, iotDevices } from "@repo/database";

import { AnalyticsAdapter } from "../../common/modules/analytics/analytics.adapter";
import type { MockAnalyticsAdapter } from "../../test/mocks/adapters/analytics.adapter.mock";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";

/**
 * Devices on the transfer route, end to end over HTTP. Production keeps a plain
 * error's details to itself, so every refusal is read there: a client moving
 * several devices learns which one stayed and why only from a listed reason code.
 */
describe("device transfer", () => {
  const testApp = TestHarness.App;
  let analyticsAdapter: MockAnalyticsAdapter;
  let owner: string;
  let lab: string;
  let partnerStation: string;

  beforeAll(async () => {
    await testApp.setup({ mock: { AnalyticsAdapter: true } });
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    analyticsAdapter = testApp.module.get(AnalyticsAdapter);
    analyticsAdapter.setFlag(FEATURE_FLAGS.DEVICE_TRANSFER, true);
    vi.stubEnv("NODE_ENV", "production");

    owner = await testApp.createTestUser({ name: "Lab owner" });
    lab = await testApp.createOrganization("Plant Sensing Lab");
    await testApp.addOrganizationMember(lab, owner, "owner");
    partnerStation = await testApp.createOrganization("Partner Field Station");
    await testApp.addOrganizationMember(partnerStation, owner, "admin");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    analyticsAdapter.reset();
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const transfer = (
    userId: string,
    resourceType: TransferableResourceType,
    id: string,
    targetOrganizationId: string,
  ) =>
    testApp
      .post(testApp.resolveOrpcPath(contract.sharing.transferResourceOrganization, { resourceType, id }))
      .withAuth(userId)
      .send({ targetOrganizationId });

  const owningOrgOf = async (deviceId: string) => {
    const [row] = await testApp.database
      .select({ organizationId: iotDevices.organizationId })
      .from(iotDevices)
      .where(eq(iotDevices.id, deviceId));
    return row.organizationId;
  };

  it("moves a device for a caller the flag admits", async () => {
    const device = await testApp.createIotDevice({ createdBy: owner, organizationId: lab });

    const res = await transfer(owner, "device", device.id, partnerStation).expect(StatusCodes.OK);

    expect(res.body).toEqual({
      resourceType: "device",
      resourceId: device.id,
      organizationId: partnerStation,
    });
    expect(await owningOrgOf(device.id)).toBe(partnerStation);
  });

  it("refuses a device with TRANSFER_DISABLED while the flag is off", async () => {
    analyticsAdapter.setFlag(FEATURE_FLAGS.DEVICE_TRANSFER, false);
    const device = await testApp.createIotDevice({ createdBy: owner, organizationId: lab });

    const res: SuperTestResponse<{ data?: unknown }> = await transfer(
      owner,
      "device",
      device.id,
      partnerStation,
    ).expect(StatusCodes.FORBIDDEN);

    expect(res.body.data).toEqual({
      code: "TRANSFER_DISABLED",
      details: { resourceType: "device", resourceId: device.id },
    });
    expect(await owningOrgOf(device.id)).toBe(lab);
  });

  it("keeps moving every other resource while the flag is off", async () => {
    analyticsAdapter.setFlag(FEATURE_FLAGS.DEVICE_TRANSFER, false);
    const macro = await testApp.createMacro({ name: "M", createdBy: owner, organizationId: lab });

    await transfer(owner, "macro", macro.id, partnerStation).expect(StatusCodes.OK);
  });

  it("refuses a phone's own device with TRANSFER_PHONE_DEVICE", async () => {
    const phone = await testApp.createIotDevice({
      createdBy: owner,
      organizationId: lab,
      deviceType: "mobile",
    });

    const res: SuperTestResponse<{ data?: unknown }> = await transfer(
      owner,
      "device",
      phone.id,
      partnerStation,
    ).expect(StatusCodes.BAD_REQUEST);

    expect(res.body.data).toEqual({
      code: "TRANSFER_PHONE_DEVICE",
      details: { resourceType: "device", resourceId: phone.id },
    });
    expect(await owningOrgOf(phone.id)).toBe(lab);
  });

  it("refuses the organization that already owns it with TRANSFER_SAME_ORGANIZATION", async () => {
    const device = await testApp.createIotDevice({ createdBy: owner, organizationId: lab });

    const res: SuperTestResponse<{ data?: unknown }> = await transfer(
      owner,
      "device",
      device.id,
      lab,
    ).expect(StatusCodes.BAD_REQUEST);

    expect(res.body.data).toEqual({
      code: "TRANSFER_SAME_ORGANIZATION",
      details: { resourceType: "device", resourceId: device.id, organizationId: lab },
    });
  });

  it("refuses a destination the caller does not belong to with TRANSFER_NOT_TARGET_MEMBER", async () => {
    const device = await testApp.createIotDevice({ createdBy: owner, organizationId: lab });
    const elsewhere = await testApp.createOrganization();

    const res: SuperTestResponse<{ data?: unknown }> = await transfer(
      owner,
      "device",
      device.id,
      elsewhere,
    ).expect(StatusCodes.FORBIDDEN);

    expect(res.body.data).toEqual({
      code: "TRANSFER_NOT_TARGET_MEMBER",
      details: { resourceType: "device", resourceId: device.id, organizationId: elsewhere },
    });
    expect(await owningOrgOf(device.id)).toBe(lab);
  });

  it("refuses a Can-edit grantee with TRANSFER_NOT_SOURCE_ADMIN", async () => {
    const device = await testApp.createIotDevice({ createdBy: owner, organizationId: lab });
    const editor = await testApp.createTestUser({ name: "Editor" });
    await testApp.addResourceAdmin("device", device.id, editor);
    const personal = await testApp.personalOrganizationId(editor);

    const res: SuperTestResponse<{ data?: unknown }> = await transfer(
      editor,
      "device",
      device.id,
      personal,
    ).expect(StatusCodes.FORBIDDEN);

    expect(res.body.data).toEqual({
      code: "TRANSFER_NOT_SOURCE_ADMIN",
      details: { resourceType: "device", resourceId: device.id },
    });
  });

  it("refuses a Can-view grantee with TRANSFER_NOT_MANAGER", async () => {
    const device = await testApp.createIotDevice({ createdBy: owner, organizationId: lab });
    const viewer = await testApp.createTestUser({ name: "Viewer" });
    await testApp.addResourceGrant({
      resourceType: "device",
      resourceId: device.id,
      granteeType: "user",
      granteeId: viewer,
      role: "viewer",
    });
    const personal = await testApp.personalOrganizationId(viewer);

    const res: SuperTestResponse<{ data?: unknown }> = await transfer(
      viewer,
      "device",
      device.id,
      personal,
    ).expect(StatusCodes.FORBIDDEN);

    expect(res.body.data).toEqual({
      code: "TRANSFER_NOT_MANAGER",
      details: { resourceType: "device", resourceId: device.id },
    });
  });

  it("refuses a device that does not exist with TRANSFER_NOT_FOUND", async () => {
    const missing = crypto.randomUUID();

    const res: SuperTestResponse<{ data?: unknown }> = await transfer(
      owner,
      "device",
      missing,
      partnerStation,
    ).expect(StatusCodes.NOT_FOUND);

    expect(res.body.data).toEqual({
      code: "TRANSFER_NOT_FOUND",
      details: { resourceType: "device", resourceId: missing },
    });
  });

  it("gives every other resource's refusals a reason code too", async () => {
    const macro = await testApp.createMacro({ name: "M", createdBy: owner, organizationId: lab });
    const elsewhere = await testApp.createOrganization();

    const res: SuperTestResponse<{ data?: unknown }> = await transfer(
      owner,
      "macro",
      macro.id,
      elsewhere,
    ).expect(StatusCodes.FORBIDDEN);

    expect(res.body.data).toEqual({
      code: "TRANSFER_NOT_TARGET_MEMBER",
      details: { resourceType: "macro", resourceId: macro.id, organizationId: elsewhere },
    });
  });
});
