import {
  IoTClient,
  CreateThingCommand,
  DeleteThingCommand,
  AddThingToThingGroupCommand,
  CreateKeysAndCertificateCommand,
  AttachThingPrincipalCommand,
  DetachThingPrincipalCommand,
  AttachPolicyCommand,
  UpdateCertificateCommand,
  DescribeEndpointCommand,
  ListThingPrincipalsCommand,
  SearchIndexCommand,
  ListTargetsForPolicyCommand,
  CreateJobCommand,
  DescribeJobCommand,
  ListJobExecutionsForJobCommand,
  DescribeJobExecutionCommand,
  CancelJobCommand,
  CancelJobExecutionCommand,
  GetJobDocumentCommand,
  InvalidRequestException,
  InvalidStateTransitionException,
  IoTServiceException,
  ResourceAlreadyExistsException,
  ResourceNotFoundException,
  ThrottlingException,
} from "@aws-sdk/client-iot";
import type { SearchIndexCommandInput } from "@aws-sdk/client-iot";
import { mockClient } from "aws-sdk-client-mock";

import { TestHarness } from "../../../../../test/test-harness";
import { ErrorCodes } from "../../../../utils/error-codes";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import type { Result } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import { AwsIotService } from "./iot.service";

const iotMock = mockClient(IoTClient);

describe("AwsIotService", () => {
  const testApp = TestHarness.App;
  let service: AwsIotService;
  let awsConfig: AwsConfigService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    iotMock.reset();
    await testApp.beforeEach();
    service = testApp.module.get(AwsIotService);
    awsConfig = testApp.module.get(AwsConfigService);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("createThing", () => {
    const input = {
      thingName: "AMBYTE_E8:F6:0A:B1:1D:D4",
      attributes: { serialNumber: "E8:F6:0A:B1:1D:D4", deviceType: "ambyte" },
    };

    it("creates the thing, adds it to the group, and returns name + arn", async () => {
      iotMock.on(CreateThingCommand).resolves({
        thingName: input.thingName,
        thingArn: "arn:aws:iot:eu-central-1:123456789012:thing/AMBYTE_E8:F6:0A:B1:1D:D4",
      });
      iotMock.on(AddThingToThingGroupCommand).resolves({});

      const result = await service.createThing(input);

      assertSuccess(result);
      expect(result.value).toEqual({
        thingName: input.thingName,
        thingArn: "arn:aws:iot:eu-central-1:123456789012:thing/AMBYTE_E8:F6:0A:B1:1D:D4",
      });

      const createCall = iotMock.commandCalls(CreateThingCommand)[0].args[0].input;
      expect(createCall).toMatchObject({
        thingName: input.thingName,
        thingTypeName: awsConfig.deviceThingTypeName,
        attributePayload: { attributes: input.attributes },
      });

      const groupCall = iotMock.commandCalls(AddThingToThingGroupCommand)[0].args[0].input;
      expect(groupCall).toMatchObject({
        thingName: input.thingName,
        thingGroupName: awsConfig.deviceThingGroupName,
      });
    });

    it("fails and skips group attachment when CreateThing returns an incomplete response", async () => {
      iotMock.on(CreateThingCommand).resolves({ thingName: input.thingName });

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
      expect(iotMock.commandCalls(AddThingToThingGroupCommand)).toHaveLength(0);
    });

    it("maps an SDK error to a create-thing failure", async () => {
      iotMock.on(CreateThingCommand).rejects(new Error("throttled"));

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
      expect(result.error.message).toContain("throttled");
    });

    it("maps an AWS ValidationException to a 400, not an outage", async () => {
      const validationError = new Error("attribute value failed regex");
      validationError.name = "ValidationException";
      iotMock.on(CreateThingCommand).rejects(validationError);

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
    });

    it("maps the modeled InvalidRequestException to a 400 as well", async () => {
      iotMock.on(CreateThingCommand).rejects(
        new InvalidRequestException({
          message: "Invalid thing name",
          $metadata: {},
        }),
      );

      const result = await service.createThing(input);

      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
    });
  });

  describe("deleteThing", () => {
    it("deletes the thing and returns success", async () => {
      iotMock.on(DeleteThingCommand).resolves({});

      const result = await service.deleteThing("AMBYTE_E8:F6:0A:B1:1D:D4");

      assertSuccess(result);
      expect(iotMock.commandCalls(DeleteThingCommand)[0].args[0].input).toEqual({
        thingName: "AMBYTE_E8:F6:0A:B1:1D:D4",
      });
    });

    it("maps an SDK error to a delete-thing failure", async () => {
      iotMock.on(DeleteThingCommand).rejects(new Error("not found"));

      const result = await service.deleteThing("missing-thing");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DELETE_THING_FAILED);
      expect(result.error.message).toContain("not found");
    });
  });

  describe("createKeysAndCertificate", () => {
    it("returns the id, arn, pem, and private key", async () => {
      iotMock.on(CreateKeysAndCertificateCommand).resolves({
        certificateId: "cert-1",
        certificateArn: "arn:aws:iot:eu-central-1:123456789012:cert/cert-1",
        certificatePem: "PEM",
        keyPair: { PrivateKey: "KEY", PublicKey: "PUB" },
      });

      const result = await service.createKeysAndCertificate();

      assertSuccess(result);
      expect(result.value).toEqual({
        certificateId: "cert-1",
        certificateArn: "arn:aws:iot:eu-central-1:123456789012:cert/cert-1",
        certificatePem: "PEM",
        publicKey: "PUB",
        privateKey: "KEY",
      });
      expect(iotMock.commandCalls(CreateKeysAndCertificateCommand)[0].args[0].input).toEqual({
        setAsActive: true,
      });
    });

    it("fails when the certificate response is incomplete", async () => {
      iotMock.on(CreateKeysAndCertificateCommand).resolves({
        certificateId: "cert-1",
        certificateArn: "arn:cert",
        certificatePem: "PEM",
      });

      const result = await service.createKeysAndCertificate();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_CERT_FAILED);
    });
  });

  describe("attachThingPrincipal / detachThingPrincipal", () => {
    it("attaches the certificate principal to the thing", async () => {
      iotMock.on(AttachThingPrincipalCommand).resolves({});

      const result = await service.attachThingPrincipal("thing-1", "arn:cert");

      assertSuccess(result);
      expect(iotMock.commandCalls(AttachThingPrincipalCommand)[0].args[0].input).toEqual({
        thingName: "thing-1",
        principal: "arn:cert",
      });
    });

    it("detaches the certificate principal from the thing", async () => {
      iotMock.on(DetachThingPrincipalCommand).resolves({});

      const result = await service.detachThingPrincipal("thing-1", "arn:cert");

      assertSuccess(result);
      expect(iotMock.commandCalls(DetachThingPrincipalCommand)[0].args[0].input).toEqual({
        thingName: "thing-1",
        principal: "arn:cert",
      });
    });

    it("maps an SDK error to an attach-principal failure", async () => {
      iotMock.on(AttachThingPrincipalCommand).rejects(new Error("nope"));

      const result = await service.attachThingPrincipal("thing-1", "arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED);
    });

    it("maps an SDK error to a detach-principal failure", async () => {
      iotMock.on(DetachThingPrincipalCommand).rejects(new Error("nope"));

      const result = await service.detachThingPrincipal("thing-1", "arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED);
    });
  });

  describe("listThingPrincipals", () => {
    it("collects principals across pages", async () => {
      iotMock
        .on(ListThingPrincipalsCommand)
        .resolvesOnce({ principals: ["arn:cert-1"], nextToken: "next" })
        .resolvesOnce({ principals: ["eu-central-1:identity-1"] });

      const result = await service.listThingPrincipals("thing-1");

      assertSuccess(result);
      expect(result.value).toEqual(["arn:cert-1", "eu-central-1:identity-1"]);
    });

    it("maps an SDK error to a list-principals failure", async () => {
      iotMock.on(ListThingPrincipalsCommand).rejects(new Error("nope"));

      const result = await service.listThingPrincipals("thing-1");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_LIST_PRINCIPALS_FAILED);
    });
  });

  describe("attachPolicy", () => {
    it("attaches a policy to the certificate", async () => {
      iotMock.on(AttachPolicyCommand).resolves({});

      const result = await service.attachPolicy("policy-1", "arn:cert");

      assertSuccess(result);
      expect(iotMock.commandCalls(AttachPolicyCommand)[0].args[0].input).toEqual({
        policyName: "policy-1",
        target: "arn:cert",
      });
    });

    it("maps an SDK error to an attach-cert-policy failure", async () => {
      iotMock.on(AttachPolicyCommand).rejects(new Error("nope"));

      const result = await service.attachPolicy("policy-1", "arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_CERT_POLICY_FAILED);
    });
  });

  describe("listPolicyTargets", () => {
    it("follows the marker through every page", async () => {
      iotMock
        .on(ListTargetsForPolicyCommand)
        .resolvesOnce({ targets: ["arn:cert/a", "arn:cert/b"], nextMarker: "page-2" })
        .resolvesOnce({ targets: ["arn:cert/c"] });

      const result = await service.listPolicyTargets("jobs-policy");

      assertSuccess(result);
      expect(result.value).toEqual(["arn:cert/a", "arn:cert/b", "arn:cert/c"]);
      expect(
        iotMock.commandCalls(ListTargetsForPolicyCommand).map(({ args }) => args[0].input),
      ).toEqual([
        { policyName: "jobs-policy", marker: undefined, pageSize: 250 },
        { policyName: "jobs-policy", marker: "page-2", pageSize: 250 },
      ]);
    });

    it("maps an SDK error", async () => {
      iotMock.on(ListTargetsForPolicyCommand).rejects(new Error("no such policy"));

      const result = await service.listPolicyTargets("jobs-policy");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_LIST_POLICY_TARGETS_FAILED);
    });
  });

  describe("jobs", () => {
    const thingArn = "arn:aws:iot:eu-central-1:123456789012:thing/AMBYTE_A";
    const input = {
      jobId: "rollout-1-0",
      targets: [thingArn],
      document: { operation: "firmware-update", family: "ambyte", version: "v2.25.1" },
      description: "Ambyte firmware v2.25.1",
      maximumPerMinute: 5,
      abort: { failedPercentage: 25, minimumExecuted: 5 },
      inProgressTimeoutMinutes: 60,
    };
    const $metadata = {};

    it("creates a job for a fixed set of things, with the presign role and the abort rule", async () => {
      iotMock.on(CreateJobCommand).resolves({ jobId: input.jobId });

      const result = await service.createJob(input);

      assertSuccess(result);
      expect(iotMock.commandCalls(CreateJobCommand)[0].args[0].input).toEqual({
        jobId: "rollout-1-0",
        targets: [thingArn],
        document: '{"operation":"firmware-update","family":"ambyte","version":"v2.25.1"}',
        description: "Ambyte firmware v2.25.1",
        targetSelection: "SNAPSHOT",
        presignedUrlConfig: { roleArn: awsConfig.iotJobsPresignRoleArn, expiresInSec: 3600 },
        jobExecutionsRolloutConfig: { maximumPerMinute: 5 },
        abortConfig: {
          criteriaList: [
            {
              failureType: "FAILED",
              action: "CANCEL",
              thresholdPercentage: 25,
              minNumberOfExecutedThings: 5,
            },
          ],
        },
        timeoutConfig: { inProgressTimeoutInMinutes: 60 },
      });
    });

    it("tells a job id that is taken apart from any other failure", async () => {
      iotMock
        .on(CreateJobCommand)
        .rejects(new ResourceAlreadyExistsException({ message: "job exists", $metadata }));

      const result = await service.createJob(input);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_JOB_ALREADY_EXISTS);
      expect(result.error.statusCode).toBe(409);
    });

    it("reads a job, without the targets AWS names as in processing", async () => {
      const createdAt = new Date("2026-12-24T10:00:00Z");
      iotMock.on(DescribeJobCommand).resolves({
        job: {
          jobId: input.jobId,
          status: "IN_PROGRESS",
          targets: [thingArn, "arn:thing/B"],
          description: input.description,
          jobProcessDetails: { processingTargets: ["arn:thing/B"] },
          createdAt,
        },
      });

      const result = await service.describeJob(input.jobId);

      assertSuccess(result);
      expect(result.value).toEqual({
        jobId: input.jobId,
        status: "IN_PROGRESS",
        description: input.description,
        targets: [thingArn, "arn:thing/B"],
        reasonCode: null,
        comment: null,
        createdAt,
        completedAt: null,
      });
    });

    it("fails when DescribeJob answers without a job", async () => {
      iotMock.on(DescribeJobCommand).resolves({});

      const result = await service.describeJob(input.jobId);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_READ_JOB_FAILED);
    });

    it("reads a job's document as it was sent, with the download still a placeholder", async () => {
      const document = '{"url":"${aws:iot:s3-presigned-url:https://bucket/ambyte/image.bin}"}';
      iotMock.on(GetJobDocumentCommand).resolves({ document });

      const result = await service.getJobDocument(input.jobId);

      assertSuccess(result);
      expect(result.value).toBe(document);
      expect(iotMock.commandCalls(GetJobDocumentCommand)[0].args[0].input).toEqual({
        jobId: input.jobId,
        beforeSubstitution: true,
      });
    });

    it("fails when GetJobDocument answers without a document", async () => {
      iotMock.on(GetJobDocumentCommand).resolves({});

      const result = await service.getJobDocument(input.jobId);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_READ_JOB_FAILED);
    });

    it("lists every page of a job's executions", async () => {
      const queuedAt = new Date("2026-12-24T10:00:00Z");
      iotMock
        .on(ListJobExecutionsForJobCommand)
        .resolvesOnce({
          executionSummaries: [{ thingArn, jobExecutionSummary: { status: "QUEUED", queuedAt } }],
          nextToken: "page-2",
        })
        .resolvesOnce({
          executionSummaries: [
            { thingArn: "arn:thing/B", jobExecutionSummary: { status: "SUCCEEDED" } },
          ],
        });

      const result = await service.listJobExecutions(input.jobId);

      assertSuccess(result);
      expect(result.value).toEqual([
        { thingArn, status: "QUEUED", queuedAt, startedAt: null, lastUpdatedAt: null },
        {
          thingArn: "arn:thing/B",
          status: "SUCCEEDED",
          queuedAt: null,
          startedAt: null,
          lastUpdatedAt: null,
        },
      ]);
      expect(iotMock.commandCalls(ListJobExecutionsForJobCommand)[1].args[0].input).toEqual({
        jobId: input.jobId,
        nextToken: "page-2",
        maxResults: 250,
      });
    });

    it("reads what a device reported about its execution", async () => {
      iotMock.on(DescribeJobExecutionCommand).resolves({
        execution: {
          thingArn,
          status: "FAILED",
          statusDetails: {
            detailsMap: { reason: "signature_invalid", runningVersion: "2.24.0" },
          },
        },
      });

      const result = await service.describeJobExecution(input.jobId, "AMBYTE_A");

      assertSuccess(result);
      expect(result.value).toMatchObject({
        thingArn,
        status: "FAILED",
        statusDetails: { reason: "signature_invalid", runningVersion: "2.24.0" },
      });
      expect(iotMock.commandCalls(DescribeJobExecutionCommand)[0].args[0].input).toEqual({
        jobId: input.jobId,
        thingName: "AMBYTE_A",
      });
    });

    it("fails when an execution answers without its thing or status", async () => {
      iotMock.on(DescribeJobExecutionCommand).resolves({});

      const result = await service.describeJobExecution(input.jobId, "AMBYTE_A");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_READ_JOB_FAILED);
    });

    it("cancels a whole job without forcing the devices that already started", async () => {
      iotMock.on(CancelJobCommand).resolves({});

      const result = await service.cancelJob(input.jobId, "Cancelled in openJII");

      assertSuccess(result);
      expect(iotMock.commandCalls(CancelJobCommand)[0].args[0].input).toEqual({
        jobId: input.jobId,
        comment: "Cancelled in openJII",
      });
    });

    it("cancels one device's execution without forcing it", async () => {
      iotMock.on(CancelJobExecutionCommand).resolves({});

      const result = await service.cancelJobExecution(input.jobId, "AMBYTE_A");

      assertSuccess(result);
      expect(iotMock.commandCalls(CancelJobExecutionCommand)[0].args[0].input).toEqual({
        jobId: input.jobId,
        thingName: "AMBYTE_A",
      });
    });

    it("tells a target that AWS does not know apart from any other failure to create a job", async () => {
      iotMock
        .on(CreateJobCommand)
        .rejects(
          new ResourceNotFoundException({ message: "Thing AMBYTE_A cannot be found.", $metadata }),
        );

      const result = await service.createJob(input);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_THING_NOT_FOUND);
      expect(result.error.statusCode).toBe(404);
      expect(result.error.message).toContain("Thing AMBYTE_A cannot be found.");
    });

    describe("every call", () => {
      type JobCall = [string, () => Promise<Result<unknown>>, ErrorCodes];

      const callsOnAnExistingJob: JobCall[] = [
        ["describeJob", () => service.describeJob("j"), ErrorCodes.AWS_IOT_READ_JOB_FAILED],
        ["getJobDocument", () => service.getJobDocument("j"), ErrorCodes.AWS_IOT_READ_JOB_FAILED],
        [
          "listJobExecutions",
          () => service.listJobExecutions("j"),
          ErrorCodes.AWS_IOT_READ_JOB_FAILED,
        ],
        [
          "describeJobExecution",
          () => service.describeJobExecution("j", "t"),
          ErrorCodes.AWS_IOT_READ_JOB_FAILED,
        ],
        ["cancelJob", () => service.cancelJob("j", "c"), ErrorCodes.AWS_IOT_CANCEL_JOB_FAILED],
        [
          "cancelJobExecution",
          () => service.cancelJobExecution("j", "t"),
          ErrorCodes.AWS_IOT_CANCEL_JOB_FAILED,
        ],
      ];
      const calls: JobCall[] = [
        ["createJob", () => service.createJob(input), ErrorCodes.AWS_IOT_CREATE_JOB_FAILED],
        ...callsOnAnExistingJob,
      ];

      it.each(callsOnAnExistingJob)(
        "%s tells a missing job and a change its state rules out from a failure",
        async (_, call) => {
          iotMock
            .onAnyCommand()
            .rejectsOnce(new ResourceNotFoundException({ message: "no such job", $metadata }))
            .rejectsOnce(
              new InvalidStateTransitionException({ message: "already in progress", $metadata }),
            );

          const missing = await call();
          const conflicting = await call();

          assertFailure(missing);
          expect(missing.error.code).toBe(ErrorCodes.AWS_IOT_JOB_NOT_FOUND);
          expect(missing.error.statusCode).toBe(404);
          assertFailure(conflicting);
          expect(conflicting.error.code).toBe(ErrorCodes.AWS_IOT_JOB_STATE_CONFLICT);
          expect(conflicting.error.statusCode).toBe(409);
        },
      );

      it.each(calls)("%s tells throttling apart from a failure", async (_, call, code) => {
        iotMock
          .onAnyCommand()
          .rejectsOnce(new ThrottlingException({ message: "Rate exceeded", $metadata }))
          .rejectsOnce(
            new IoTServiceException({
              name: "TooManyRequestsException",
              $fault: "client",
              message: "Too many requests",
              $metadata: { httpStatusCode: 429 },
            }),
          )
          .rejects(new Error("socket hang up"));

        const throttled = [await call(), await call()];
        const failed = await call();

        for (const result of throttled) {
          assertFailure(result);
          expect(result.error.code).toBe(ErrorCodes.AWS_IOT_JOBS_THROTTLED);
          expect(result.error.statusCode).toBe(429);
        }
        assertFailure(failed);
        expect(failed.error.code).toBe(code);
      });
    });

    describe("local endpoint", () => {
      const LOCAL = "http://localhost:8930";

      function clientOf(call: { thisValue: unknown }): IoTClient {
        if (!(call.thisValue instanceof IoTClient)) {
          throw new Error("The command was not sent through an IoTClient");
        }
        return call.thisValue;
      }

      beforeEach(() => {
        vi.spyOn(awsConfig, "iotJobsEndpoint", "get").mockReturnValue(LOCAL);
        service = new AwsIotService(awsConfig);
      });

      afterEach(() => {
        vi.restoreAllMocks();
      });

      it("sends job calls there with placeholder credentials, and certificate calls to AWS", async () => {
        iotMock.on(DescribeJobCommand).resolves({ job: { status: "COMPLETED" } });
        iotMock.on(AttachPolicyCommand).resolves({});

        assertSuccess(await service.describeJob("j"));
        assertSuccess(await service.attachPolicy("jobs-policy", "arn:cert/a"));

        const jobsClient = clientOf(iotMock.commandCalls(DescribeJobCommand)[0]);
        await expect(jobsClient.config.endpoint?.()).resolves.toEqual(
          expect.objectContaining({ hostname: "localhost", port: 8930 }),
        );
        await expect(jobsClient.config.credentials()).resolves.toEqual(
          expect.objectContaining({ accessKeyId: "local" }),
        );

        const certificateClient = clientOf(iotMock.commandCalls(AttachPolicyCommand)[0]);
        expect(certificateClient).not.toBe(jobsClient);
        expect(certificateClient.config.endpoint).toBeUndefined();
      });

      it("says so when nothing listens there", async () => {
        iotMock
          .on(DescribeJobCommand)
          .rejects(Object.assign(new Error(""), { code: "ECONNREFUSED" }));

        const result = await service.describeJob("j");

        assertFailure(result);
        expect(result.error.message).toBe(
          `Device jobs endpoint ${LOCAL} refused the connection; is the local rig running?`,
        );
      });
    });

    it("sends job calls to AWS when no endpoint is set", async () => {
      iotMock.on(DescribeJobCommand).resolves({ job: { status: "COMPLETED" } });

      assertSuccess(await service.describeJob("j"));

      const client: unknown = iotMock.commandCalls(DescribeJobCommand)[0].thisValue;
      expect(client).toMatchObject({ config: { endpoint: undefined } });
    });
  });

  describe("updateCertificateStatus", () => {
    it("sets the certificate status", async () => {
      iotMock.on(UpdateCertificateCommand).resolves({});

      const result = await service.updateCertificateStatus("cert-1", "REVOKED");

      assertSuccess(result);
      expect(iotMock.commandCalls(UpdateCertificateCommand)[0].args[0].input).toEqual({
        certificateId: "cert-1",
        newStatus: "REVOKED",
      });
    });

    it("maps an SDK error to an update-cert failure", async () => {
      iotMock.on(UpdateCertificateCommand).rejects(new Error("nope"));

      const result = await service.updateCertificateStatus("cert-1", "INACTIVE");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_UPDATE_CERT_FAILED);
    });
  });

  describe("describeDataEndpoint", () => {
    const ENDPOINT = "abc123-ats.iot.eu-central-1.amazonaws.com";

    // The cache lives on the instance, so these tests use fresh instances
    // instead of the module singleton.
    const freshService = () => new AwsIotService(awsConfig);

    it("resolves the ATS data endpoint", async () => {
      iotMock.on(DescribeEndpointCommand).resolves({ endpointAddress: ENDPOINT });

      const result = await freshService().describeDataEndpoint();

      assertSuccess(result);
      expect(result.value).toBe(ENDPOINT);
      expect(iotMock.commandCalls(DescribeEndpointCommand)[0].args[0].input).toEqual({
        endpointType: "iot:Data-ATS",
      });
    });

    it("caches a resolved endpoint for the instance lifetime", async () => {
      iotMock.on(DescribeEndpointCommand).resolves({ endpointAddress: ENDPOINT });
      const cached = freshService();

      const first = await cached.describeDataEndpoint();
      const second = await cached.describeDataEndpoint();

      assertSuccess(first);
      assertSuccess(second);
      expect(second.value).toBe(ENDPOINT);
      expect(iotMock.commandCalls(DescribeEndpointCommand)).toHaveLength(1);
    });

    it("does not cache a failure", async () => {
      iotMock
        .on(DescribeEndpointCommand)
        .rejectsOnce(new Error("throttled"))
        .resolves({ endpointAddress: ENDPOINT });
      const cached = freshService();

      const first = await cached.describeDataEndpoint();
      assertFailure(first);
      expect(first.error.code).toBe(ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED);

      const second = await cached.describeDataEndpoint();
      assertSuccess(second);
      expect(second.value).toBe(ENDPOINT);
      expect(iotMock.commandCalls(DescribeEndpointCommand)).toHaveLength(2);
    });

    it("fails when AWS returns no endpoint address", async () => {
      iotMock.on(DescribeEndpointCommand).resolves({});

      const result = await freshService().describeDataEndpoint();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED);
    });
  });

  describe("probeDataEndpoint", () => {
    it("asks AWS every time, even after the endpoint is cached", async () => {
      iotMock
        .on(DescribeEndpointCommand)
        .resolves({ endpointAddress: "abc123-ats.iot.amazonaws.com" });
      const probed = new AwsIotService(awsConfig);

      await probed.describeDataEndpoint();
      const first = await probed.probeDataEndpoint();
      const second = await probed.probeDataEndpoint();

      assertSuccess(first);
      assertSuccess(second);
      expect(iotMock.commandCalls(DescribeEndpointCommand)).toHaveLength(3);
    });

    it("reports a failure under the endpoint error code", async () => {
      iotMock.on(DescribeEndpointCommand).rejects(new Error("throttled"));

      const result = await new AwsIotService(awsConfig).probeDataEndpoint();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED);
    });
  });

  describe("searchThingsConnectivity", () => {
    const namesFromQuery = (queryString: string | undefined): string[] => {
      if (!queryString) {
        throw new Error("SearchIndex requires a query");
      }

      const terms = queryString.split(" OR ");
      if (terms.length > 12) {
        throw new Error("InvalidQueryException: queries support at most 12 terms");
      }
      if (queryString.length > 900) {
        throw new Error("SearchIndex query exceeded the character budget");
      }

      return terms.map((term) => {
        expect(term).toMatch(/^thingName:"[^"]+"$/);
        return term.slice('thingName:"'.length, -1);
      });
    };

    const indexedThing = (thingName: string) => ({
      thingName,
      connectivity: { connected: true, timestamp: 1000 },
    });

    const expectConnectivity = (
      connectivity: Awaited<ReturnType<AwsIotService["searchThingsConnectivity"]>>,
      thingNames: string[],
    ) => {
      assertSuccess(connectivity);
      expect(connectivity.value).toEqual(
        new Map(
          thingNames.map((thingName) => [
            thingName,
            { thingName, connected: true, lastSeenAt: "1970-01-01T00:00:01.000Z" },
          ]),
        ),
      );
    };

    it("returns an empty map without asking AWS for empty input", async () => {
      const result = await service.searchThingsConnectivity([]);

      assertSuccess(result);
      expect(result.value).toEqual(new Map());
      expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(0);
    });

    it("maps indexed things to connectivity with an ISO last-seen", async () => {
      iotMock.on(SearchIndexCommand).resolves({
        things: [
          { thingName: "AMBYTE_A", connectivity: { connected: true, timestamp: 1755079200000 } },
          { thingName: "AMBYTE_B", connectivity: { connected: false, timestamp: 0 } },
        ],
      });

      const result = await service.searchThingsConnectivity(["AMBYTE_A", "AMBYTE_B"]);

      assertSuccess(result);
      expect(result.value.get("AMBYTE_A")).toEqual({
        thingName: "AMBYTE_A",
        connected: true,
        lastSeenAt: new Date(1755079200000).toISOString(),
      });
      // A zero timestamp means the index never recorded a state change.
      expect(result.value.get("AMBYTE_B")).toEqual({
        thingName: "AMBYTE_B",
        connected: false,
        lastSeenAt: null,
      });
    });

    it("omits things absent from the index response", async () => {
      iotMock.on(SearchIndexCommand).resolves({ things: [] });

      const result = await service.searchThingsConnectivity(["AMBYTE_MISSING"]);

      assertSuccess(result);
      expect(result.value.size).toBe(0);
    });

    it("follows nextToken pagination within a chunk", async () => {
      iotMock
        .on(SearchIndexCommand)
        .resolvesOnce({
          things: [{ thingName: "AMBYTE_A", connectivity: { connected: true, timestamp: 1 } }],
          nextToken: "page-2",
        })
        .resolvesOnce({
          things: [{ thingName: "AMBYTE_B", connectivity: { connected: true, timestamp: 2 } }],
        });

      const result = await service.searchThingsConnectivity(["AMBYTE_A", "AMBYTE_B"]);

      assertSuccess(result);
      expect(result.value.size).toBe(2);
      expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
    });

    it.each([
      { count: 12, searches: 1 },
      { count: 13, searches: 2 },
      { count: 23, searches: 2 },
      { count: 120, searches: 10 },
    ])(
      "retrieves all $count short names in $searches valid searches",
      async ({ count, searches }) => {
        const thingNames = Array.from({ length: count }, (_, i) => `D${String(i)}`);
        iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => ({
          things: namesFromQuery(input.queryString).map(indexedThing),
        }));

        const result = await service.searchThingsConnectivity(thingNames);

        expectConnectivity(result, thingNames);
        const calls = iotMock.commandCalls(SearchIndexCommand);
        expect(calls).toHaveLength(searches);
        expect(calls.flatMap((call) => namesFromQuery(call.args[0].input.queryString))).toEqual(
          thingNames,
        );
      },
    );

    it("splits long names by the character budget before reaching 12 terms", async () => {
      const thingNames = Array.from(
        { length: 13 },
        (_, i) => `device-${String(i).padStart(3, "0")}-${"a".repeat(117)}`,
      );
      iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => ({
        things: namesFromQuery(input.queryString).map(indexedThing),
      }));

      const result = await service.searchThingsConnectivity(thingNames);

      expectConnectivity(result, thingNames);
      const calls = iotMock.commandCalls(SearchIndexCommand);
      expect(calls).toHaveLength(3);
      for (const call of calls) {
        expect(namesFromQuery(call.args[0].input.queryString).length).toBeLessThan(12);
      }
      expect(calls.flatMap((call) => namesFromQuery(call.args[0].input.queryString))).toEqual(
        thingNames,
      );
    });

    it("quotes names containing colons and hyphens", async () => {
      const thingNames = ["AMBYTE_E8:F6:0A:B1:1D:D4", "MULTISPEQ-123_abc"];
      iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => ({
        things: namesFromQuery(input.queryString).map(indexedThing),
      }));

      const result = await service.searchThingsConnectivity(thingNames);

      expectConnectivity(result, thingNames);
      expect(iotMock.commandCalls(SearchIndexCommand)[0].args[0].input.queryString).toBe(
        'thingName:"AMBYTE_E8:F6:0A:B1:1D:D4" OR thingName:"MULTISPEQ-123_abc"',
      );
    });

    it("starts batches in parallel and follows each batch's own pagination token", async () => {
      const thingNames = Array.from({ length: 23 }, (_, i) => `D${String(i)}`);
      let releaseFirstPages!: () => void;
      const firstPages = new Promise<void>((resolve) => {
        releaseFirstPages = resolve;
      });
      let startedBatches = 0;
      iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
        const names = namesFromQuery(input.queryString);
        const token = `next-${names[0]}`;
        if (input.nextToken === undefined) {
          startedBatches += 1;
          await firstPages;
          return { things: [indexedThing(names[0])], nextToken: token };
        }

        expect(input.nextToken).toBe(token);
        return { things: names.slice(1).map(indexedThing) };
      });

      const pending = service.searchThingsConnectivity(thingNames);
      const initialBatchCount = startedBatches;
      releaseFirstPages();
      const result = await pending;

      expect(initialBatchCount).toBe(2);
      expectConnectivity(result, thingNames);
      const calls = iotMock.commandCalls(SearchIndexCommand);
      expect(calls).toHaveLength(4);
      for (const firstPage of calls.filter((call) => call.args[0].input.nextToken === undefined)) {
        const queryString = firstPage.args[0].input.queryString;
        const names = namesFromQuery(queryString);
        expect(calls.filter((call) => call.args[0].input.queryString === queryString)).toHaveLength(
          2,
        );
        expect(
          calls.find(
            (call) =>
              call.args[0].input.queryString === queryString &&
              call.args[0].input.nextToken === `next-${names[0]}`,
          ),
        ).toBeDefined();
      }
    });

    it.each(["D0", "D12"])(
      "fails the whole lookup when the batch starting with %s rejects",
      async (failedBatch) => {
        const thingNames = Array.from({ length: 23 }, (_, i) => `D${String(i)}`);
        iotMock.on(SearchIndexCommand).callsFake((input: SearchIndexCommandInput) => {
          const names = namesFromQuery(input.queryString);
          if (names[0] === failedBatch) {
            throw new Error("batch unavailable");
          }
          return { things: names.map(indexedThing) };
        });

        const result = await service.searchThingsConnectivity(thingNames);

        assertFailure(result);
        expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
        expect(result.error.message).toContain("batch unavailable");
        expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(2);
      },
    );

    it.each([false, true])(
      "caps concurrent searches across lookups (two lookups: %s)",
      async (two) => {
        const names = Array.from({ length: 400 }, (_, i) => `D${String(i)}`);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        let active = 0;
        let peak = 0;
        iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
          active++;
          peak = Math.max(peak, active);
          await gate;
          active--;
          return { things: namesFromQuery(input.queryString).map(indexedThing) };
        });
        const first = service.searchThingsConnectivity(names);
        const second = two ? service.searchThingsConnectivity(names) : undefined;
        await vi.waitFor(() => expect(active).toBe(4));
        release();
        expectConnectivity(await first, names);
        if (second) expectConnectivity(await second, names);
        expect(peak).toBe(4);
        expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(two ? 68 : 34);
      },
    );

    it("keeps a slot through pagination and skips queued chunks after a late failure", async () => {
      const names = Array.from({ length: 72 }, (_, i) => `D${String(i)}`);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const completed: string[] = [];
      iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
        const batch = namesFromQuery(input.queryString);
        if (batch[0] === "D0") {
          if (input.nextToken) throw new Error("page unavailable");
          return { nextToken: "next" };
        }
        await gate;
        completed.push(batch[0]);
        return { things: batch.map(indexedThing) };
      });
      const result = await service.searchThingsConnectivity(names);
      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
      expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(5);
      expect(iotMock.commandCalls(SearchIndexCommand)[4].args[0].input.nextToken).toBe("next");
      release();
      await vi.waitFor(() => expect(completed).toEqual(["D12", "D24", "D36"]));
      let releaseNext!: () => void;
      const nextGate = new Promise<void>((resolve) => {
        releaseNext = resolve;
      });
      let active = 0;
      iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
        active++;
        await nextGate;
        return { things: namesFromQuery(input.queryString).map(indexedThing) };
      });
      const nextLookups = Array.from({ length: 4 }, (_, i) =>
        service.searchThingsConnectivity([`later${String(i)}`]),
      );
      try {
        await vi.waitFor(() => expect(active).toBe(4));
      } finally {
        releaseNext();
      }
      const results = await Promise.all(nextLookups);
      results.forEach((value, i) => expectConnectivity(value, [`later${String(i)}`]));
    });

    it("aborts stalled batches and lets a queued lookup proceed", async () => {
      vi.useFakeTimers();
      try {
        const signals: AbortSignal[] = [];
        iotMock.on(SearchIndexCommand).callsFake(async (input: SearchIndexCommandInput) => {
          const batch = namesFromQuery(input.queryString);
          if (batch[0] === "healthy") return { things: batch.map(indexedThing) };
          const call = iotMock.commandCalls(SearchIndexCommand).at(-1);
          const args = call?.args as unknown as [SearchIndexCommand, { abortSignal?: AbortSignal }];
          const signal = args[1].abortSignal;
          if (!signal) throw new Error("Missing abort signal");
          signals.push(signal);
          return await new Promise<never>((_, reject) => {
            signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          });
        });
        const stalled = service.searchThingsConnectivity(
          Array.from({ length: 48 }, (_, i) => `D${String(i)}`),
        );
        const healthy = service.searchThingsConnectivity(["healthy"]);
        expect(signals).toHaveLength(4);
        await vi.advanceTimersByTimeAsync(10_000);
        const result = await stalled;
        assertFailure(result);
        expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
        expect(result.error.message).toContain("timed out");
        expect(signals.every((signal) => signal.aborted)).toBe(true);
        expectConnectivity(await healthy, ["healthy"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("times out a batch that continues to return pages", async () => {
      vi.useFakeTimers();
      try {
        iotMock.on(SearchIndexCommand).callsFake(async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
          return { nextToken: "next" };
        });
        const pending = service.searchThingsConnectivity(["D0"]);
        await vi.advanceTimersByTimeAsync(10_000);
        const result = await pending;
        assertFailure(result);
        expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
        expect(result.error.message).toContain("timed out");
        expect(iotMock.commandCalls(SearchIndexCommand)).toHaveLength(10);
      } finally {
        vi.useRealTimers();
      }
    });

    it("maps an AWS failure to the search-index error code", async () => {
      iotMock.on(SearchIndexCommand).rejects(new Error("index not ready"));

      const result = await service.searchThingsConnectivity(["AMBYTE_A"]);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
    });
  });
});
