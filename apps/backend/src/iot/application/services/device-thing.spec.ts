import {
  CognitoIdentityClient,
  GetOpenIdTokenForDeveloperIdentityCommand,
} from "@aws-sdk/client-cognito-identity";
import {
  AddThingToThingGroupCommand,
  AttachThingPrincipalCommand,
  CreateThingCommand,
  CreateKeysAndCertificateCommand,
  DeleteThingCommand,
  DescribeThingCommand,
  DetachThingPrincipalCommand,
  AttachPolicyCommand,
  UpdateCertificateCommand,
  IoTClient,
  ListThingPrincipalsCommand,
  ResourceNotFoundException,
  ResourceAlreadyExistsException,
} from "@aws-sdk/client-iot";
import type {
  CreateThingCommandInput,
  AttachThingPrincipalCommandInput,
  DeleteThingCommandInput,
  DescribeThingCommandInput,
  ListThingPrincipalsCommandInput,
  UpdateCertificateCommandInput,
} from "@aws-sdk/client-iot";
import { mockClient } from "aws-sdk-client-mock";

import {
  createSecondaryDatabase,
  deviceGroupMembers,
  ensurePersonalOrganization,
  eq,
  iotCertificateRevocations,
  iotDevices,
  iotThingCleanupClaims,
  sql,
} from "@repo/database";

import { AwsAdapter } from "../../../common/modules/aws/aws.adapter.ts";
import { ErrorCodes } from "../../../common/utils/error-codes.ts";
import { assertFailure, assertSuccess } from "../../../common/utils/fp-utils.ts";
import { ExperimentDataOutboxWorker } from "../../../experiments/application/services/experiment-data-outbox.worker.ts";
import { ExperimentDataOutboxRepository } from "../../../experiments/core/repositories/experiment-data-outbox.repository.ts";
import { TestHarness } from "../../../test/test-harness.ts";
import { IotDeviceRepository } from "../../core/repositories/iot-device.repository.ts";
import { BulkRegisterIotDevicesUseCase } from "../use-cases/bulk-register-iot-devices/bulk-register-iot-devices.ts";
import { DeleteIotDeviceUseCase } from "../use-cases/delete-iot-device/delete-iot-device.ts";
import { EnsureConnectedDeviceUseCase } from "../use-cases/ensure-connected-device/ensure-connected-device.ts";
import { EnsureMobileDeviceUseCase } from "../use-cases/ensure-mobile-device/ensure-mobile-device.ts";
import { IssueIotCredentialsUseCase } from "../use-cases/issue-iot-credentials/issue-iot-credentials.ts";
import { RegisterIotDeviceUseCase } from "../use-cases/register-iot-device/register-iot-device.ts";
import { ReinstateIotDeviceUseCase } from "../use-cases/reinstate-iot-device/reinstate-iot-device.ts";
import { RetireIotDeviceUseCase } from "../use-cases/retire-iot-device/retire-iot-device.ts";
import { RevokeIotCredentialsUseCase } from "../use-cases/revoke-iot-credentials/revoke-iot-credentials.ts";
import { RotateIotCredentialsUseCase } from "../use-cases/rotate-iot-credentials/rotate-iot-credentials.ts";
import { DeviceThingService } from "./device-thing.ts";
import { IotCertificateRevocationWorker } from "./iot-certificate-revocation.worker.ts";

const mockIotClient = () => mockClient(IoTClient);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe("AWS Thing lifecycle", () => {
  const testApp = TestHarness.App;
  const serialNumber = "58:CF:79:12:34:56";
  const family = "ambit";
  const thingName = `${family}_58cf79123456`;
  const thingArn = `arn:aws:iot:eu-central-1:000000000000:thing/${thingName}`;
  const things = new Map<
    string,
    {
      thingArn: string;
      attributes: Record<string, string>;
      version: number;
      principals: Set<string>;
    }
  >();
  const missingThing = () =>
    new ResourceNotFoundException({ $metadata: {}, message: "Thing missing" });
  const createThing = ({ thingName: name, attributePayload }: CreateThingCommandInput) => {
    if (!name) throw new Error("Missing Thing name");
    const attributes = attributePayload?.attributes ?? {};
    const existing = things.get(name);
    if (existing && JSON.stringify(existing.attributes) !== JSON.stringify(attributes)) {
      throw new ResourceAlreadyExistsException({ $metadata: {}, message: "Name already taken" });
    }
    const arn = `arn:aws:iot:eu-central-1:000000000000:thing/${name}`;
    if (!existing)
      things.set(name, { thingArn: arn, attributes, version: 1, principals: new Set() });
    return { thingName: name, thingArn: arn };
  };
  const listThingPrincipals = ({ thingName: name }: ListThingPrincipalsCommandInput) => {
    const current = name && things.get(name);
    if (!current) throw missingThing();
    return { principals: [...current.principals] };
  };
  const deleteThing = ({ thingName: name, expectedVersion }: DeleteThingCommandInput) => {
    const current = name && things.get(name);
    if (!name || !current) throw missingThing();
    expect(expectedVersion).toBe(current.version);
    expect(current.principals.size).toBe(0);
    things.delete(name);
    return {};
  };
  let iot: ReturnType<typeof mockIotClient>;
  let userId: string;
  let repo: IotDeviceRepository;
  let deletion: DeleteIotDeviceUseCase;
  let provisioning: DeviceThingService;

  beforeAll(async () => {
    await testApp.setup();
    iot = mockIotClient();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    userId = await testApp.createTestUser({ name: "Owner" });
    repo = testApp.module.get(IotDeviceRepository);
    deletion = testApp.module.get(DeleteIotDeviceUseCase);
    provisioning = testApp.module.get(DeviceThingService);
    things.clear();
    iot.reset();
    iot.on(CreateThingCommand).callsFake(createThing);
    iot.on(AddThingToThingGroupCommand).resolves({});
    iot.on(DescribeThingCommand).callsFake(({ thingName: name }: DescribeThingCommandInput) => {
      const current = name && things.get(name);
      if (!current) throw missingThing();
      return current;
    });
    iot.on(ListThingPrincipalsCommand).callsFake(listThingPrincipals);
    iot.on(DeleteThingCommand).callsFake(deleteThing);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    iot.restore();
    await testApp.teardown();
  });

  const registeredDevice = async () => {
    const result = await testApp.module
      .get(EnsureConnectedDeviceUseCase)
      .execute({ family, serialNumber }, userId);
    assertSuccess(result);
    if (!result.value.device) {
      throw new Error("Expected the owner to receive their device");
    }
    return result.value.device;
  };

  const expectRemoved = async (id: string) => {
    expect(await repo.findById(id)).toMatchObject({ value: null });
    expect(things.size).toBe(0);
  };

  const useCertificateFake = () => {
    const statuses = new Map<string, string>();
    const create = () => {
      const certificateId = `cert-${statuses.size + 1}`;
      statuses.set(certificateId, "ACTIVE");
      return {
        certificateId,
        certificateArn: `arn:${certificateId}`,
        certificatePem: "pem",
        keyPair: { PublicKey: "public", PrivateKey: "private" },
      };
    };
    const updateStatus = ({ certificateId, newStatus }: UpdateCertificateCommandInput) => {
      if (!certificateId || !newStatus || !statuses.has(certificateId)) {
        throw new Error("Missing certificate or status");
      }
      statuses.set(certificateId, newStatus);
      return {};
    };
    const getPrincipals = ({ thingName: name }: AttachThingPrincipalCommandInput) => {
      const thing = name && things.get(name);
      if (!thing) throw missingThing();
      return thing.principals;
    };
    iot.on(CreateKeysAndCertificateCommand).callsFake(create);
    iot.on(AttachThingPrincipalCommand).callsFake((input: AttachThingPrincipalCommandInput) => {
      if (!input.principal) throw new Error("Missing principal");
      getPrincipals(input).add(input.principal);
      return {};
    });
    iot.on(DetachThingPrincipalCommand).callsFake((input: AttachThingPrincipalCommandInput) => {
      if (!input.principal) throw new Error("Missing principal");
      getPrincipals(input).delete(input.principal);
      return {};
    });
    iot.on(UpdateCertificateCommand).callsFake(updateStatus);
    iot.on(AttachPolicyCommand).resolves({});
    return { statuses, create, updateStatus };
  };

  it("keeps the database available during provisioning and lets deletion retry after it", async () => {
    const device = await registeredDevice();
    const provisionDb = createSecondaryDatabase();
    const service = new DeviceThingService(
      testApp.module.get(AwsAdapter),
      new IotDeviceRepository(provisionDb.database),
      testApp.module.get(ExperimentDataOutboxRepository),
      testApp.module.get(ExperimentDataOutboxWorker),
    );
    const started = deferred();
    const finish = deferred();
    iot.on(AddThingToThingGroupCommand).callsFake(async () => {
      started.resolve();
      await finish.promise;
      return {};
    });

    const provision = service.ensureThing(device);
    try {
      await Promise.race([started.promise, provision]);
      expect(things.get(thingName)?.thingArn).toBe(thingArn);

      let queryFinished = false;
      const unrelatedQuery = provisionDb.database.execute(sql`select 1`).then(() => {
        queryFinished = true;
      });
      try {
        await vi.waitFor(() => expect(queryFinished).toBe(true));
      } catch (error) {
        finish.resolve();
        throw error;
      } finally {
        await unrelatedQuery;
      }

      const overlappingDelete = await deletion.execute(device.id, userId);
      assertFailure(overlappingDelete);
      expect(overlappingDelete.error).toMatchObject({
        statusCode: 409,
        code: ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS,
      });
      expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn: null } });
      expect(things.get(thingName)?.thingArn).toBe(thingArn);
    } finally {
      finish.resolve();
      await provision;
      await provisionDb.close();
    }

    assertSuccess(await provision);
    expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn } });
    assertSuccess(await deletion.execute(device.id, userId));
    await expectRemoved(device.id);
  });

  it("blocks provisioning once deletion claims a partially created Thing", async () => {
    const device = await registeredDevice();
    iot.on(AddThingToThingGroupCommand).rejectsOnce(new Error("Group add failed"));
    assertFailure(await provisioning.ensureThing(device));
    expect(things.get(thingName)?.thingArn).toBe(thingArn);

    const started = deferred();
    const finish = deferred();
    iot.on(ListThingPrincipalsCommand).callsFake(async () => {
      started.resolve();
      await finish.promise;
      return { principals: [] };
    });
    const removing = deletion.execute(device.id, userId);
    try {
      await Promise.race([started.promise, removing]);
      const overlappingProvision = await provisioning.ensureThing(device);
      assertFailure(overlappingProvision);
      expect(overlappingProvision.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
      const competingCertificate = await repo.transaction((tx) =>
        repo.saveCertificate(tx, device.id, {
          certificateId: "new-certificate",
          certificateArn: "arn:aws:iot:eu-central-1:000000000000:cert/new-certificate",
        }),
      );
      assertFailure(competingCertificate);
      expect(competingCertificate.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
    } finally {
      finish.resolve();
      await removing;
    }

    assertSuccess(await removing);
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(1);
    await expectRemoved(device.id);
  });

  it("can delete by name after the ARN write fails", async () => {
    const device = await registeredDevice();
    iot.on(CreateThingCommand).callsFakeOnce((input: CreateThingCommandInput) => {
      createThing(input);
      // PostgreSQL rejects NUL bytes in text values after AWS returns success.
      return { thingName, thingArn: "\u0000" };
    });

    const failed = await provisioning.ensureThing(device);
    assertFailure(failed);
    expect(failed.error.statusCode).toBe(500);
    expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn: null } });
    expect(things.get(thingName)?.thingArn).toBe(thingArn);

    assertSuccess(await deletion.execute(device.id, userId));
    await expectRemoved(device.id);
  });

  it("reuses the same Thing when provisioning retries after group attachment fails", async () => {
    const device = await registeredDevice();
    iot.on(AddThingToThingGroupCommand).rejectsOnce(new Error("Group add failed"));

    assertFailure(await provisioning.ensureThing(device));
    expect(things.get(thingName)?.thingArn).toBe(thingArn);
    assertSuccess(await provisioning.ensureThing(device));

    expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn } });
    expect([...things.keys()]).toEqual([thingName]);
  });

  it("retries provisioning after a failed lease release expires", async () => {
    const device = await registeredDevice();
    await testApp.database.execute(sql`
      alter table iot_devices add constraint test_block_claim_release
        check (thing_lifecycle is distinct from 'attempted')
    `);
    iot.on(AddThingToThingGroupCommand).rejectsOnce(new Error("Group add failed"));
    try {
      const failed = await provisioning.ensureThing(device);
      assertFailure(failed);
      expect(failed.error.message).toBe("Group add failed");
      const retry = await provisioning.ensureThing(device);
      assertFailure(retry);
      expect(retry.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
    } finally {
      await testApp.database.execute(sql`
        alter table iot_devices drop constraint test_block_claim_release
      `);
    }

    await expireClaim(device.id);
    assertSuccess(await provisioning.ensureThing(device));
    expect(things.get(thingName)?.attributes.openJiiDeviceId).toBe(device.id);
  });

  it("retries the row deletion after AWS cleanup has already succeeded", async () => {
    const device = await registeredDevice();
    assertSuccess(await provisioning.ensureThing(device));
    vi.spyOn(testApp.module.get(ExperimentDataOutboxRepository), "owe").mockRejectedValueOnce(
      new Error("Outbox write failed"),
    );

    assertFailure(await deletion.execute(device.id, userId));
    expect(things.size).toBe(0);
    expect(await repo.findById(device.id)).toMatchObject({ value: { thingArn } });
    const retryProvision = await provisioning.ensureThing(device);
    assertFailure(retryProvision);
    expect(retryProvision.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);

    assertSuccess(await deletion.execute(device.id, userId));
    await expectRemoved(device.id);
  });

  it("deletes an attempted device when AWS never created its Thing", async () => {
    const device = await registeredDevice();
    iot.on(CreateThingCommand).rejectsOnce(new Error("CreateThing rejected"));

    assertFailure(await provisioning.ensureThing(device));
    assertSuccess(await deletion.execute(device.id, userId));
    expect(iot.commandCalls(DescribeThingCommand)).toHaveLength(1);
    expect(iot.commandCalls(ListThingPrincipalsCommand)).toHaveLength(0);
    expect(iot.commandCalls(DeleteThingCommand)).toHaveLength(0);
    await expectRemoved(device.id);
  });

  it("returns not found without creating a Thing when offline deletion wins", async () => {
    const device = await registeredDevice();
    assertSuccess(await deletion.execute(device.id, userId));

    const result = await provisioning.ensureThing(device);

    assertFailure(result);
    expect(result.error).toMatchObject({ statusCode: 404, code: ErrorCodes.IOT_DEVICE_NOT_FOUND });
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(0);
    expect(iot.commandCalls(ListThingPrincipalsCommand)).toHaveLength(0);
    await expectRemoved(device.id);
  });

  it("leaves the connected winner's Thing alone when web registration loses the insert", async () => {
    const registerWeb = testApp.module.get(RegisterIotDeviceUseCase);
    const lookup = new IotDeviceRepository(testApp.database);
    const checked = deferred();
    const resume = deferred();
    vi.spyOn(repo, "findBySerialNumber").mockImplementationOnce(async (serial) => {
      const result = await lookup.findBySerialNumber(serial);
      checked.resolve();
      await resume.promise;
      return result;
    });

    const web = registerWeb.execute({ deviceType: family, serialNumber }, userId);
    const connected = await (async () => {
      try {
        await Promise.race([checked.promise, web]);
        const device = await registeredDevice();
        assertSuccess(await provisioning.ensureThing(device));
        return device;
      } finally {
        resume.resolve();
        await web;
      }
    })();

    const rejected = await web;
    assertFailure(rejected);
    expect(rejected.error.statusCode).toBe(409);
    expect(await repo.findById(connected.id)).toMatchObject({ value: { thingArn } });
    expect(things.get(thingName)?.thingArn).toBe(thingArn);
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(1);
  });

  it("reuses the web winner's row while its Thing is being provisioned", async () => {
    const started = deferred();
    const finish = deferred();
    iot.on(AddThingToThingGroupCommand).callsFake(async () => {
      started.resolve();
      await finish.promise;
      return {};
    });

    const web = testApp.module
      .get(RegisterIotDeviceUseCase)
      .execute({ deviceType: family, serialNumber }, userId);
    const connected = await (async () => {
      try {
        await Promise.race([started.promise, web]);
        return await registeredDevice();
      } finally {
        finish.resolve();
        await web;
      }
    })();

    const registered = await web;
    assertSuccess(registered);
    expect(registered.value.id).toBe(connected.id);
    expect(await repo.findById(connected.id)).toMatchObject({ value: { thingArn } });
    expect(things.get(thingName)?.thingArn).toBe(thingArn);
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(1);
  });

  const expireClaim = (deviceId: string) =>
    testApp.database
      .update(iotDevices)
      .set({ thingClaimExpiresAt: new Date(0) })
      .where(eq(iotDevices.id, deviceId));

  it("takes over an expired provision, reuses the Thing, and refuses the late owner's write", async () => {
    const device = await registeredDevice();
    const started = deferred();
    const finish = deferred();
    iot.on(AddThingToThingGroupCommand).callsFakeOnce(async () => {
      started.resolve();
      await finish.promise;
      return {};
    });

    const old = provisioning.ensureThing(device);
    try {
      await Promise.race([started.promise, old]);
      await expireClaim(device.id);
      const replacement = await provisioning.ensureThing(device);
      assertSuccess(replacement);
      expect(replacement.value.thingArn).toBe(thingArn);
    } finally {
      finish.resolve();
    }

    const late = await old;
    assertFailure(late);
    expect(late.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
    expect(await repo.findById(device.id)).toMatchObject({
      value: { thingArn, thingClaimToken: null },
    });
    expect(things.get(thingName)?.attributes.openJiiDeviceId).toBe(device.id);
    expect(iot.commandCalls(DeleteThingCommand)).toHaveLength(0);
  });

  it("removes a Thing created after a takeover already deleted its row", async () => {
    const device = await registeredDevice();
    const started = deferred();
    const finish = deferred();
    iot
      .on(CreateThingCommand)
      .callsFakeOnce(async (input: CreateThingCommandInput) => {
        started.resolve();
        await finish.promise;
        return createThing(input);
      })
      .callsFake(createThing);

    const old = provisioning.ensureThing(device);
    try {
      await Promise.race([started.promise, old]);
      await expireClaim(device.id);
      assertSuccess(await deletion.execute(device.id, userId));
    } finally {
      finish.resolve();
    }

    assertFailure(await old);
    expect(iot.commandCalls(AddThingToThingGroupCommand)).toHaveLength(0);
    await expectRemoved(device.id);
  });

  it("keeps a replacement row's Thing when the previous generation completes late", async () => {
    const device = await registeredDevice();
    const started = deferred();
    const finish = deferred();
    iot
      .on(CreateThingCommand)
      .callsFakeOnce(async (input: CreateThingCommandInput) => {
        started.resolve();
        await finish.promise;
        return createThing(input);
      })
      .callsFake(createThing);

    const old = provisioning.ensureThing(device);
    try {
      await Promise.race([started.promise, old]);
      await expireClaim(device.id);
      assertSuccess(await deletion.execute(device.id, userId));
      const replacement = await registeredDevice();
      assertSuccess(await provisioning.ensureThing(replacement));
      expect(replacement.id).not.toBe(device.id);
      finish.resolve();

      assertFailure(await old);
      expect(things.get(thingName)?.attributes.openJiiDeviceId).toBe(replacement.id);
      expect(iot.commandCalls(DeleteThingCommand)).toHaveLength(0);
    } finally {
      finish.resolve();
      await old;
    }
  });

  it("blocks name reuse between late cleanup's DescribeThing and DeleteThing", async () => {
    const device = await registeredDevice();
    const started = deferred();
    const finish = deferred();
    iot
      .on(CreateThingCommand)
      .callsFakeOnce(async (input: CreateThingCommandInput) => {
        started.resolve();
        await finish.promise;
        return createThing(input);
      })
      .callsFake(createThing);

    const late = provisioning.ensureThing(device);
    try {
      await Promise.race([started.promise, late]);
      await expireClaim(device.id);
      assertSuccess(await deletion.execute(device.id, userId));

      const replacement = await registeredDevice();
      const competing = deferred();
      const resumeDelete = deferred();
      iot.on(DeleteThingCommand).callsFakeOnce(async (input: DeleteThingCommandInput) => {
        // A second cleanup of the old generation completes while this delete is in flight.
        things.delete(thingName);
        competing.resolve();
        await resumeDelete.promise;
        return deleteThing(input);
      });

      finish.resolve();
      try {
        await Promise.race([competing.promise, late]);
        const attempted = await provisioning.ensureThing(replacement);
        assertFailure(attempted);
        expect(attempted.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
      } finally {
        resumeDelete.resolve();
        await late;
      }

      assertSuccess(await provisioning.ensureThing(replacement));
      expect(things.get(thingName)?.attributes.openJiiDeviceId).toBe(replacement.id);
    } finally {
      finish.resolve();
      await late;
    }
  });

  it("does not delete a replacement when late cleanup loses its reservation during DescribeThing", async () => {
    const device = await registeredDevice();
    const started = deferred();
    const finish = deferred();
    iot
      .on(CreateThingCommand)
      .callsFakeOnce(async (input: CreateThingCommandInput) => {
        started.resolve();
        await finish.promise;
        return createThing(input);
      })
      .callsFake(createThing);

    const late = provisioning.ensureThing(device);
    try {
      await Promise.race([started.promise, late]);
      await expireClaim(device.id);
      assertSuccess(await deletion.execute(device.id, userId));

      const replacement = await registeredDevice();
      iot.on(DescribeThingCommand).callsFake(async () => {
        const previous = things.get(thingName);
        await testApp.database
          .update(iotThingCleanupClaims)
          .set({ expiresAt: new Date(0) })
          .where(eq(iotThingCleanupClaims.thingName, thingName));
        things.delete(thingName);
        await provisioning.ensureThing(replacement);
        return previous;
      });

      finish.resolve();
      assertFailure(await late);
      expect(iot.commandCalls(DeleteThingCommand)).toHaveLength(0);
      expect(things.get(thingName)?.attributes.openJiiDeviceId).toBe(replacement.id);
      expect(await repo.findById(replacement.id)).toMatchObject({ value: { thingArn } });
    } finally {
      finish.resolve();
      await late;
    }
  });

  it("takes over a deletion whose owner lost its lease before the final write", async () => {
    const device = await registeredDevice();
    assertSuccess(await provisioning.ensureThing(device));
    const started = deferred();
    const finish = deferred();
    iot
      .on(ListThingPrincipalsCommand)
      .callsFakeOnce(async () => {
        started.resolve();
        await finish.promise;
        return { principals: [] };
      })
      .callsFake(listThingPrincipals);

    const old = deletion.execute(device.id, userId);
    try {
      await Promise.race([started.promise, old]);
      await expireClaim(device.id);
      assertSuccess(await deletion.execute(device.id, userId));
    } finally {
      finish.resolve();
    }

    const late = await old;
    assertFailure(late);
    expect(late.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
    expect(iot.commandCalls(DeleteThingCommand)).toHaveLength(1);
    await expectRemoved(device.id);
  });

  it("retires a connection-only device and treats an AWS 404 as no cleanup", async () => {
    const device = await registeredDevice();
    const retirement = testApp.module.get(RetireIotDeviceUseCase);
    assertSuccess(await retirement.execute(device.id, userId));
    expect(iot.commandCalls(DescribeThingCommand)).toHaveLength(0);

    const legacy = await testApp.createIotDevice({ createdBy: userId });
    assertSuccess(await retirement.execute(legacy.id, userId));
    expect(iot.commandCalls(DescribeThingCommand)).toHaveLength(1);
    expect(iot.commandCalls(ListThingPrincipalsCommand)).toHaveLength(0);
    expect(await repo.findById(legacy.id)).toMatchObject({ value: { status: "retired" } });
  });

  it("recreates a missing legacy Thing after retirement and reinstatement", async () => {
    const legacy = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: family,
      thingArn,
      thingName,
    });
    const retirement = testApp.module.get(RetireIotDeviceUseCase);
    const reinstatement = testApp.module.get(ReinstateIotDeviceUseCase);
    const issue = testApp.module.get(IssueIotCredentialsUseCase);
    useCertificateFake();

    const retired = await retirement.execute(legacy.id, userId);
    assertSuccess(retired);
    expect(retired.value.thingArn).toBeNull();
    assertSuccess(await reinstatement.execute(legacy.id, userId));
    const issued = await issue.execute(legacy.id, userId);
    assertSuccess(issued);
    expect(things.get(thingName)?.principals).toEqual(new Set([issued.value.certificateArn]));
    expect(await repo.findById(legacy.id)).toMatchObject({
      value: { status: "active", thingArn, certificateId: issued.value.certificateId },
    });
  });

  it("never deletes or detaches principals from a foreign Thing with the same name", async () => {
    createThing({ thingName, attributePayload: { attributes: { serialNumber } } });
    things.get(thingName)?.principals.add("foreign-cert");
    const result = await testApp.module
      .get(RegisterIotDeviceUseCase)
      .execute({ deviceType: family, serialNumber }, userId);
    assertSuccess(result);
    expect(result.value).toMatchObject({ provisioningStatus: "pending", thingArn: null });
    expect(await repo.findById(result.value.id)).toMatchObject({ value: { thingLifecycle: null } });

    // An ambiguous prior failure must still check ownership before cleanup.
    await testApp.database
      .update(iotDevices)
      .set({ thingLifecycle: "attempted" })
      .where(eq(iotDevices.id, result.value.id));
    assertSuccess(await deletion.execute(result.value.id, userId));
    expect(iot.commandCalls(DescribeThingCommand)).toHaveLength(1);
    expect(iot.commandCalls(DetachThingPrincipalCommand)).toHaveLength(0);
    expect(iot.commandCalls(DeleteThingCommand)).toHaveLength(0);
    expect(things.get(thingName)?.principals).toEqual(new Set(["foreign-cert"]));
  });

  it("admits only one of two concurrent inserts written with different MAC spellings", async () => {
    const independent = createSecondaryDatabase();
    const otherRepo = new IotDeviceRepository(independent.database);
    const observer = createSecondaryDatabase();
    const organizationId = await ensurePersonalOrganization(testApp.database, { id: userId });
    const inserted = deferred();
    const finish = deferred();

    const left = repo.transaction(async (tx) => {
      const device = await repo.create(
        tx,
        { thingName, serialNumber, deviceType: family },
        userId,
        organizationId,
      );
      inserted.resolve();
      await finish.promise;
      return device;
    });
    try {
      await Promise.race([inserted.promise, left]);
      const right = otherRepo.transaction(async (tx) => {
        await tx.execute(sql`set local application_name = 'mac-registration-race'`);
        return otherRepo.create(
          tx,
          {
            thingName: "another-thing",
            serialNumber: "58-cf-79-12-34-56",
            deviceType: family,
          },
          userId,
          organizationId,
        );
      });
      try {
        await vi.waitFor(async () => {
          const status = await observer.database.execute(sql`
            select wait_event_type from pg_stat_activity
            where application_name = 'mac-registration-race'
              and query like 'insert into "iot_devices"%'
          `);
          expect(status[0]).toMatchObject({ wait_event_type: "Lock" });
        });
      } finally {
        finish.resolve();
        await right;
      }
      const [winner, loser] = await Promise.all([left, right]);
      assertSuccess(winner);
      assertFailure(loser);
      expect(loser.error.statusCode).toBe(409);
      expect(winner.value.serialNumber).toBe("58cf79123456");
      expect(await repo.findBySerialNumber("58CF79123456")).toMatchObject({
        value: { id: winner.value.id },
      });
    } finally {
      finish.resolve();
      await left;
      await independent.close();
      await observer.close();
    }
  });

  it("groups committed rows while AWS provisioning is pending", async () => {
    iot.on(CreateThingCommand).rejectsOnce(new Error("AWS unavailable")).callsFake(createThing);
    const result = await testApp.module.get(BulkRegisterIotDevicesUseCase).execute(
      {
        deviceType: family,
        devices: [{ serialNumber }],
        group: { name: "Batch 1" },
      },
      userId,
    );
    assertSuccess(result);
    const [row] = result.value.devices;
    expect(row).toMatchObject({
      error: null,
      device: { serialNumber: "58cf79123456", provisioningStatus: "pending", thingArn: null },
    });
    expect(result.value.groupId).toBeTruthy();
    expect(result.value.groupError).toBeNull();
    expect(await testApp.database.select().from(deviceGroupMembers)).toMatchObject([
      { groupId: result.value.groupId, deviceId: row.device?.id },
    ]);
  });

  it("accepts a 128-character Thing name, rejects longer ones and deletes impossible legacy names offline", async () => {
    const registerWeb = testApp.module.get(RegisterIotDeviceUseCase);
    const atLimit = "s".repeat(128 - family.length - 1);
    const registered = await registerWeb.execute(
      { deviceType: family, serialNumber: atLimit },
      userId,
    );
    assertSuccess(registered);
    expect(registered.value.thingName).toHaveLength(128);

    const tooLong = await registerWeb.execute(
      { deviceType: family, serialNumber: atLimit + "s" },
      userId,
    );
    assertFailure(tooLong);
    expect(tooLong.error.statusCode).toBe(400);
    expect(await repo.findBySerialNumber(atLimit + "s")).toMatchObject({ value: null });

    const impossible = await testApp.createIotDevice({
      createdBy: userId,
      thingName: "x".repeat(129),
      thingArn: null,
    });
    const issue = await provisioning.ensureThing(impossible);
    assertFailure(issue);
    expect(issue.error.statusCode).toBe(400);
    assertSuccess(await deletion.execute(impossible.id, userId));
    expect(iot.commandCalls(DescribeThingCommand)).toHaveLength(0);
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(1);
  });

  it("rejects an install id that would make an overlong Thing name before saving the phone", async () => {
    const installId = "x".repeat(122);
    const result = await testApp.module
      .get(EnsureMobileDeviceUseCase)
      .execute({ installId }, userId);
    assertFailure(result);
    expect(result.error.statusCode).toBe(400);
    expect(await repo.findBySerialNumber(installId)).toMatchObject({ value: null });
    expect(iot.commandCalls(CreateThingCommand)).toHaveLength(0);
  });

  it("keeps a phone registered while its Thing is missing, then activates it with the ARN", async () => {
    const mobile = testApp.module.get(EnsureMobileDeviceUseCase);
    const installId = "test-phone";
    iot.on(CreateThingCommand).rejectsOnce(new Error("AWS unavailable")).callsFake(createThing);

    assertFailure(await mobile.execute({ installId }, userId));
    expect(await repo.findBySerialNumber(installId)).toMatchObject({
      value: { status: "registered", thingArn: null },
    });

    const finished = await mobile.execute({ installId }, userId);
    assertSuccess(finished);
    expect(finished.value.status).toBe("active");
    expect(finished.value.thingArn).toContain(installId);
  });

  it("leaves a reinstated phone registered until it can provision its Thing", async () => {
    const phone = await testApp.createIotDevice({
      createdBy: userId,
      deviceType: "mobile",
      serialNumber: "retired-phone",
      thingName: "mobile_retired-phone",
      status: "retired",
      thingArn: null,
    });
    const reinstatement = testApp.module.get(ReinstateIotDeviceUseCase);
    const reinstated = await reinstatement.execute(phone.id, userId);
    assertSuccess(reinstated);
    expect(reinstated.value).toMatchObject({ status: "registered", thingArn: null });
    expect(things.size).toBe(0);

    const cognito = mockClient(CognitoIdentityClient);
    try {
      cognito.on(GetOpenIdTokenForDeveloperIdentityCommand).resolves({
        IdentityId: "eu-central-1:identity-id",
        Token: "token",
      });
      iot
        .on(AttachThingPrincipalCommand)
        .rejectsOnce(new Error("Attachment unavailable"))
        .callsFake(({ principal }: AttachThingPrincipalCommandInput) => {
          if (!principal) throw new Error("Missing principal");
          things.get(phone.thingName)?.principals.add(principal);
          return {};
        });
      const mobile = testApp.module.get(EnsureMobileDeviceUseCase);
      const provisioned = await mobile.execute({ installId: phone.serialNumber }, userId);
      assertSuccess(provisioned);
      expect(provisioned.value).toMatchObject({ id: phone.id, status: "active" });
      expect(provisioned.value.thingArn).toBe(things.get(phone.thingName)?.thingArn);
      expect(things.get(phone.thingName)?.principals.size).toBe(0);
      assertSuccess(await mobile.execute({ installId: phone.serialNumber }, userId));
      expect(things.get(phone.thingName)?.principals).toEqual(
        new Set(["eu-central-1:identity-id"]),
      );
    } finally {
      cognito.restore();
    }
  });

  it("keeps the certificate issued after the losing request checked eligibility", async () => {
    const device = await registeredDevice();
    assertSuccess(await provisioning.ensureThing(device));
    const { statuses, create } = useCertificateFake();
    const winningCertificate = create();
    const independent = createSecondaryDatabase();
    try {
      const locked = await independent.database.transaction(async (tx) => {
        await tx
          .select({ id: iotDevices.id })
          .from(iotDevices)
          .where(eq(iotDevices.id, device.id))
          .for("update");
        const issue = testApp.module.get(IssueIotCredentialsUseCase);
        const losing = issue.execute(device.id, userId);
        await vi.waitFor(async () => {
          await tx.execute(sql`select pg_stat_clear_snapshot()`);
          const [claim] = await tx.execute(sql`
            select wait_event_type from pg_stat_activity
            where wait_event_type = 'Lock' and query like 'select % from "iot_devices"%for update%'
          `);
          expect(claim).toBeDefined();
        });
        await repo.saveCertificate(tx, device.id, winningCertificate, device);
        things.get(thingName)?.principals.add(winningCertificate.certificateArn);
        return { losing };
      });
      const losing = await locked.losing;
      assertFailure(losing);
      expect(losing.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
      expect(await repo.findById(device.id)).toMatchObject({
        value: { status: "active", certificateId: winningCertificate.certificateId },
      });
      expect([...statuses.values()].filter((status) => status === "ACTIVE")).toEqual(["ACTIVE"]);
      expect(things.get(thingName)?.principals).toEqual(
        new Set([winningCertificate.certificateArn]),
      );
    } finally {
      await independent.close();
    }
  });

  it("keeps a rotated certificate when an earlier revoke resumes", async () => {
    const device = await registeredDevice();
    const { statuses, updateStatus } = useCertificateFake();
    const issue = testApp.module.get(IssueIotCredentialsUseCase);
    const revoke = testApp.module.get(RevokeIotCredentialsUseCase);
    const rotate = testApp.module.get(RotateIotCredentialsUseCase);
    const original = await issue.execute(device.id, userId);
    assertSuccess(original);

    const started = deferred();
    const resume = deferred();
    iot
      .on(UpdateCertificateCommand)
      .callsFakeOnce(async (input: UpdateCertificateCommandInput) => {
        started.resolve();
        await resume.promise;
        return updateStatus(input);
      })
      .callsFake(updateStatus);

    const pending = revoke.execute(device.id, userId);
    try {
      await Promise.race([started.promise, pending]);
      const rotated = await rotate.execute(device.id, userId);
      assertSuccess(rotated);
      resume.resolve();
      const stale = await pending;
      assertFailure(stale);
      expect(stale.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
      expect(await repo.findById(device.id)).toMatchObject({
        value: { status: "active", certificateId: rotated.value.certificateId },
      });
      expect(statuses.get(original.value.certificateId)).toBe("REVOKED");
      expect(statuses.get(rotated.value.certificateId)).toBe("ACTIVE");
      expect(things.get(thingName)?.principals).toEqual(new Set([rotated.value.certificateArn]));
    } finally {
      resume.resolve();
      await pending;
    }
  });

  it("revokes an issued certificate if the device disappears before persistence", async () => {
    const device = await registeredDevice();
    const { statuses } = useCertificateFake();
    const issue = testApp.module.get(IssueIotCredentialsUseCase);
    iot
      .on(AttachPolicyCommand)
      .callsFakeOnce(async () => {
        assertSuccess(await deletion.execute(device.id, userId));
        return {};
      })
      .resolves({});

    const result = await issue.execute(device.id, userId);

    assertFailure(result);
    expect(result.error.code).toBe(ErrorCodes.IOT_CREDENTIALS_ISSUE_FAILED);
    expect([...statuses.values()]).toEqual(["REVOKED"]);
    await expectRemoved(device.id);
  });

  it("recovers an owed certificate revocation after rotation has committed", async () => {
    const device = await registeredDevice();
    assertSuccess(await provisioning.ensureThing(device));
    const oldId = "old-cert";
    const oldArn = `arn:aws:iot:eu-central-1:000000000000:cert/${oldId}`;
    const newId = "replacement-cert";
    const newArn = `arn:aws:iot:eu-central-1:000000000000:cert/${newId}`;
    const certificates = new Map([[oldId, "ACTIVE"]]);
    await repo.transaction((tx) =>
      repo.saveCertificate(tx, device.id, { certificateId: oldId, certificateArn: oldArn }),
    );
    things.get(thingName)?.principals.add(oldArn);

    iot.on(CreateKeysAndCertificateCommand).callsFake(() => {
      certificates.set(newId, "ACTIVE");
      return {
        certificateId: newId,
        certificateArn: newArn,
        certificatePem: "pem",
        keyPair: { PublicKey: "public", PrivateKey: "private" },
      };
    });
    iot.on(AttachThingPrincipalCommand).callsFake(() => {
      things.get(thingName)?.principals.add(newArn);
      return {};
    });
    iot.on(AttachPolicyCommand).resolves({});
    iot
      .on(UpdateCertificateCommand)
      .rejectsOnce(new Error("Task lost before revocation"))
      .callsFake(() => {
        certificates.set(oldId, "REVOKED");
        return {};
      });
    iot.on(DetachThingPrincipalCommand).callsFake(() => {
      things.get(thingName)?.principals.delete(oldArn);
      return {};
    });

    assertSuccess(await testApp.module.get(RotateIotCredentialsUseCase).execute(device.id, userId));
    expect(await repo.findById(device.id)).toMatchObject({ value: { certificateId: newId } });
    expect(certificates.get(oldId)).toBe("ACTIVE");
    expect(await testApp.database.select().from(iotCertificateRevocations)).toMatchObject([
      { certificateId: oldId, certificateArn: oldArn, thingName },
    ]);

    await testApp.database.update(iotCertificateRevocations).set({ retryAt: new Date(0) });
    await testApp.module.get(IotCertificateRevocationWorker).drainOnSchedule();
    expect(certificates.get(oldId)).toBe("REVOKED");
    expect(certificates.get(newId)).toBe("ACTIVE");
    expect(things.get(thingName)?.principals).toEqual(new Set([newArn]));
    expect(await testApp.database.select().from(iotCertificateRevocations)).toEqual([]);
  });

  it("keeps the winning certificate when two rotations start with the same previous certificate", async () => {
    const device = await registeredDevice();
    assertSuccess(await provisioning.ensureThing(device));
    assertSuccess(
      await repo.transaction((tx) =>
        repo.saveCertificate(tx, device.id, {
          certificateId: "previous",
          certificateArn: "arn:previous",
        }),
      ),
    );
    const toRevoke: string[] = [];
    let next = 0;
    iot.on(CreateKeysAndCertificateCommand).callsFake(() => {
      const id = `cert-${++next}`;
      return {
        certificateId: id,
        certificateArn: `arn:${id}`,
        certificatePem: "pem",
        keyPair: { PublicKey: "public", PrivateKey: "private" },
      };
    });
    const firstAttached = deferred();
    const resumeFirst = deferred();
    iot
      .on(AttachThingPrincipalCommand)
      .callsFakeOnce(async () => {
        firstAttached.resolve();
        await resumeFirst.promise;
        return {};
      })
      .resolves({});
    iot.on(AttachPolicyCommand).resolves({});
    iot.on(DetachThingPrincipalCommand).resolves({});
    iot
      .on(UpdateCertificateCommand)
      .callsFake(({ certificateId }: UpdateCertificateCommandInput) => {
        if (certificateId) toRevoke.push(certificateId);
        return {};
      });

    const rotation = testApp.module.get(RotateIotCredentialsUseCase);
    const first = rotation.execute(device.id, userId);
    try {
      await Promise.race([firstAttached.promise, first]);
      const winner = await rotation.execute(device.id, userId);
      assertSuccess(winner);
      expect(winner.value.certificateId).toBe("cert-2");
    } finally {
      resumeFirst.resolve();
    }

    const loser = await first;
    assertFailure(loser);
    expect(loser.error.code).toBe(ErrorCodes.IOT_DEVICE_OPERATION_IN_PROGRESS);
    expect(await repo.findById(device.id)).toMatchObject({ value: { certificateId: "cert-2" } });
    expect(toRevoke).toEqual(["previous", "cert-1"]);
  });
});
