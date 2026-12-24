import { eq, iotDevices } from "@repo/database";

import { AwsAdapter } from "../../../common/modules/aws/aws.adapter";
import { ErrorCodes } from "../../../common/utils/error-codes";
import {
  AppError,
  assertFailure,
  assertSuccess,
  failure,
  success,
} from "../../../common/utils/fp-utils";
import { TestHarness } from "../../../test/test-harness";
import { AttachJobsPolicyStep } from "./attach-jobs-policy.step";

describe("AttachJobsPolicyStep", () => {
  const testApp = TestHarness.App;
  let step: AttachJobsPolicyStep;
  let aws: AwsAdapter;
  let userId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({});
    step = testApp.module.get(AttachJobsPolicyStep);
    aws = testApp.module.get(AwsAdapter);
  });

  afterEach(() => {
    testApp.afterEach();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  const activeDevice = (certificateArn: string) =>
    testApp.createIotDevice({
      createdBy: userId,
      status: "active",
      certificateId: certificateArn,
      certificateArn,
    });

  async function listChanges() {
    const changes = await step.listChanges();
    assertSuccess(changes);
    return changes.value;
  }

  it("lists the active devices whose certificate lacks the policy", async () => {
    const lacking = await activeDevice("arn:cert/lacking");
    await activeDevice("arn:cert/carrying");
    await testApp.createIotDevice({ createdBy: userId, status: "active" });
    for (const status of ["registered", "revoked", "retired"] as const) {
      await testApp.createIotDevice({
        createdBy: userId,
        status,
        certificateArn: `arn:cert/${status}`,
      });
    }
    vi.spyOn(aws, "listJobsPolicyTargets").mockResolvedValue(
      success(["arn:cert/carrying", "eu-central-1:a-cognito-identity"]),
    );
    const attachSpy = vi.spyOn(aws, "attachJobsPolicy");

    const changes = await listChanges();

    expect(changes.map(({ subject }) => subject)).toEqual([lacking.id]);
    expect(attachSpy).not.toHaveBeenCalled();
  });

  it("attaches the jobs policy and no other", async () => {
    await activeDevice("arn:cert/lacking");
    vi.spyOn(aws, "listJobsPolicyTargets").mockResolvedValue(success([]));
    const attachSpy = vi.spyOn(aws, "attachJobsPolicy").mockResolvedValue(success(undefined));
    const attachAllSpy = vi.spyOn(aws, "attachDevicePolicies");

    const [change] = await listChanges();
    const applied = await change.apply();

    assertSuccess(applied);
    expect(applied.value).toBe(true);
    expect(attachSpy).toHaveBeenCalledExactlyOnceWith("arn:cert/lacking");
    expect(attachAllSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["was given a new certificate", { certificateArn: "arn:cert/new" }],
    ["was retired", { status: "retired" as const, certificateArn: null }],
  ])("leaves a certificate alone when its device %s since the listing", async (_, patch) => {
    const device = await activeDevice("arn:cert/old");
    vi.spyOn(aws, "listJobsPolicyTargets").mockResolvedValue(success([]));
    const attachSpy = vi.spyOn(aws, "attachJobsPolicy");
    const [change] = await listChanges();
    await testApp.database.update(iotDevices).set(patch).where(eq(iotDevices.id, device.id));

    const applied = await change.apply();

    assertSuccess(applied);
    expect(applied.value).toBe(false);
    expect(attachSpy).not.toHaveBeenCalled();
  });

  it("lists nothing when AWS does not say what carries the policy", async () => {
    await activeDevice("arn:cert/a");
    const error = AppError.internal("down", ErrorCodes.AWS_IOT_LIST_POLICY_TARGETS_FAILED);
    vi.spyOn(aws, "listJobsPolicyTargets").mockResolvedValue(failure(error));

    const changes = await step.listChanges();

    assertFailure(changes);
    expect(changes.error).toBe(error);
  });

  it("passes on why a policy could not be attached", async () => {
    await activeDevice("arn:cert/a");
    const error = AppError.internal("denied", ErrorCodes.AWS_IOT_ATTACH_CERT_POLICY_FAILED);
    vi.spyOn(aws, "listJobsPolicyTargets").mockResolvedValue(success([]));
    vi.spyOn(aws, "attachJobsPolicy").mockResolvedValue(failure(error));

    const [change] = await listChanges();
    const applied = await change.apply();

    assertFailure(applied);
    expect(applied.error).toBe(error);
  });
});
