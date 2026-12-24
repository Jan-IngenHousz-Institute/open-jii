import { TestHarness } from "../../../test/test-harness";
import { ErrorCodes } from "../../utils/error-codes";
import { AppError, assertFailure, assertSuccess, failure, success } from "../../utils/fp-utils";
import { AwsAdapter } from "./aws.adapter";
import { CognitoService } from "./services/cognito/cognito.service";
import { AwsConfigService } from "./services/config/config.service";
import { AwsIotService } from "./services/iot/iot.service";
import { AwsLambdaService } from "./services/lambda/lambda.service";
import { AwsLocationService } from "./services/location/location.service";
import { AwsS3Service } from "./services/s3/s3.service";
import type { IotUploadUrl } from "./services/s3/s3.types";

describe("AwsAdapter", () => {
  const testApp = TestHarness.App;
  let awsAdapter: AwsAdapter;
  let awsLocationService: AwsLocationService;
  let cognitoService: CognitoService;
  let awsLambdaService: AwsLambdaService;
  let awsConfigService: AwsConfigService;
  let awsS3Service: AwsS3Service;
  let awsIotService: AwsIotService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    awsAdapter = testApp.module.get(AwsAdapter);
    awsLocationService = testApp.module.get(AwsLocationService);
    cognitoService = testApp.module.get(CognitoService);
    awsLambdaService = testApp.module.get(AwsLambdaService);
    awsConfigService = testApp.module.get(AwsConfigService);
    awsS3Service = testApp.module.get(AwsS3Service);
    awsIotService = testApp.module.get(AwsIotService);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("searchPlaces", () => {
    it("should return successful search results when AWS Location Service returns places", async () => {
      const mockPlaces = [
        {
          label: "New York City, NY, USA",
          latitude: 40.7128,
          longitude: -74.006,
          country: "USA",
          region: "NY",
          municipality: "New York City",
          postalCode: "10001",
        },
      ];

      // Mock the AWS Location Service searchPlaces method
      vi.spyOn(awsLocationService, "searchPlaces").mockResolvedValue(mockPlaces);

      const result = await awsAdapter.searchPlaces({ query: "New York" });

      assertSuccess(result);
      expect(result.value).toEqual(mockPlaces);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(awsLocationService.searchPlaces).toHaveBeenCalledWith({ query: "New York" });
    });

    it("should return failure when AWS Location Service throws an error", async () => {
      // Mock the AWS Location Service to throw an error
      vi.spyOn(awsLocationService, "searchPlaces").mockRejectedValue(new Error("Service error"));

      const result = await awsAdapter.searchPlaces({ query: "Error" });

      assertFailure(result);
      expect(result.error.message).toContain("Place search failed: Service error");
    });

    it("should return failure when AWS Location Service throws a non-Error object", async () => {
      vi.spyOn(awsLocationService, "searchPlaces").mockRejectedValue("Unknown error string");

      const result = await awsAdapter.searchPlaces({ query: "Error" });

      assertFailure(result);
      expect(result.error.message).toContain("Unknown error occurred during place search");
    });
  });

  describe("geocodeLocation", () => {
    it("should return successful geocoding results when AWS Location Service returns coordinates", async () => {
      const mockGeocodeResults = [
        {
          label: "123 Main St, New York, NY 10001, USA",
          latitude: 40.7128,
          longitude: -74.006,
          country: "USA",
          region: "NY",
          municipality: "New York",
          postalCode: "10001",
        },
      ];

      // Mock the AWS Location Service geocodeLocation method
      vi.spyOn(awsLocationService, "geocodeLocation").mockResolvedValue(mockGeocodeResults);

      const result = await awsAdapter.geocodeLocation({ latitude: 40.7128, longitude: -74.006 });

      assertSuccess(result);
      expect(result.value).toEqual(mockGeocodeResults);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(awsLocationService.geocodeLocation).toHaveBeenCalledWith({
        latitude: 40.7128,
        longitude: -74.006,
      });
    });

    it("should return failure when AWS Location Service throws an error during geocoding", async () => {
      // Mock the AWS Location Service to throw an error
      vi.spyOn(awsLocationService, "geocodeLocation").mockRejectedValue(
        new Error("Invalid coordinates"),
      );

      const result = await awsAdapter.geocodeLocation({ latitude: 999, longitude: 999 });

      assertFailure(result);
      expect(result.error.message).toContain("Geocoding failed: Invalid coordinates");
    });

    it("should return failure when AWS Location Service throws a non-Error object during geocoding", async () => {
      vi.spyOn(awsLocationService, "geocodeLocation").mockRejectedValue("Unknown geocoding error");

      const result = await awsAdapter.geocodeLocation({ latitude: 40.7128, longitude: -74.006 });

      assertFailure(result);
      expect(result.error.message).toContain("Unknown error occurred during geocoding");
    });
  });

  describe("getCognitoIdentityId", () => {
    it("resolves the identity id through the developer-identity path", async () => {
      vi.spyOn(cognitoService, "getOpenIdToken").mockResolvedValue(
        success({ identityId: "eu-central-1:identity-id-123", token: "mock-openid-token" }),
      );

      const result = await awsAdapter.getCognitoIdentityId("user-1");

      assertSuccess(result);
      expect(result.value).toBe("eu-central-1:identity-id-123");
    });

    it("propagates a token failure", async () => {
      vi.spyOn(cognitoService, "getOpenIdToken").mockResolvedValue(
        failure(AppError.internal("Token failed", ErrorCodes.AWS_COGNITO_TOKEN_FAILED)),
      );

      const result = await awsAdapter.getCognitoIdentityId("user-1");

      assertFailure(result);
    });
  });

  describe("thing principals", () => {
    it("passes list, attach and detach through to the IoT service", async () => {
      const list = vi
        .spyOn(awsIotService, "listThingPrincipals")
        .mockResolvedValue(success(["arn:principal"]));
      const attach = vi
        .spyOn(awsIotService, "attachThingPrincipal")
        .mockResolvedValue(success(undefined));
      const detach = vi
        .spyOn(awsIotService, "detachThingPrincipal")
        .mockResolvedValue(success(undefined));

      const listed = await awsAdapter.listThingPrincipals("thing-a");
      assertSuccess(listed);
      expect(listed.value).toEqual(["arn:principal"]);
      expect(list).toHaveBeenCalledWith("thing-a");

      assertSuccess(await awsAdapter.attachThingPrincipal("thing-a", "arn:principal"));
      expect(attach).toHaveBeenCalledWith("thing-a", "arn:principal");

      assertSuccess(await awsAdapter.detachThingPrincipal("thing-a", "arn:principal"));
      expect(detach).toHaveBeenCalledWith("thing-a", "arn:principal");
    });
  });

  describe("getIotCredentials", () => {
    it("should return IoT credentials when both cognito steps succeed", async () => {
      const userId = "test-user-123";
      const mockTokenResult = {
        identityId: "eu-central-1:identity-id-123",
        token: "mock-openid-token",
      };
      const mockCredentials = {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        sessionToken: "mock-session-token",
        expiration: new Date("2026-02-06T12:00:00Z"),
      };

      vi.spyOn(cognitoService, "getOpenIdToken").mockResolvedValue(success(mockTokenResult));
      vi.spyOn(cognitoService, "attachIotPolicy").mockResolvedValue(success(undefined));
      vi.spyOn(cognitoService, "getCredentialsForIdentity").mockResolvedValue(
        success(mockCredentials),
      );

      const result = await awsAdapter.getIotCredentials(userId);

      assertSuccess(result);
      expect(result.value).toEqual(mockCredentials);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(cognitoService.getOpenIdToken).toHaveBeenCalledWith(userId);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(cognitoService.getCredentialsForIdentity).toHaveBeenCalledWith(
        mockTokenResult.identityId,
        mockTokenResult.token,
      );
    });

    it("should return failure when attachIotPolicy fails", async () => {
      const userId = "test-user-123";
      const mockTokenResult = {
        identityId: "eu-central-1:identity-id-123",
        token: "mock-openid-token",
      };
      const error = AppError.internal("IoT attach failed", ErrorCodes.AWS_IOT_ATTACH_POLICY_FAILED);

      vi.spyOn(cognitoService, "getOpenIdToken").mockResolvedValue(success(mockTokenResult));
      vi.spyOn(cognitoService, "attachIotPolicy").mockResolvedValue(failure(error));

      const result = await awsAdapter.getIotCredentials(userId);

      assertFailure(result);
      expect(result.error.message).toBe("IoT attach failed");
    });

    it("should return failure when getOpenIdToken fails", async () => {
      const userId = "test-user-123";
      const error = AppError.internal("Token failed", ErrorCodes.AWS_COGNITO_TOKEN_FAILED);

      vi.spyOn(cognitoService, "getOpenIdToken").mockResolvedValue(failure(error));
      const credsSpy = vi.spyOn(cognitoService, "getCredentialsForIdentity");

      const result = await awsAdapter.getIotCredentials(userId);

      assertFailure(result);
      expect(result.error.message).toBe("Token failed");
      expect(credsSpy).not.toHaveBeenCalled();
    });

    it("should return failure when getCredentialsForIdentity fails", async () => {
      const userId = "test-user-123";
      const mockTokenResult = {
        identityId: "eu-central-1:identity-id-123",
        token: "mock-openid-token",
      };
      const error = AppError.internal(
        "Credentials failed",
        ErrorCodes.AWS_COGNITO_CREDENTIALS_FAILED,
      );

      vi.spyOn(cognitoService, "getOpenIdToken").mockResolvedValue(success(mockTokenResult));
      vi.spyOn(cognitoService, "attachIotPolicy").mockResolvedValue(success(undefined));
      vi.spyOn(cognitoService, "getCredentialsForIdentity").mockResolvedValue(failure(error));

      const result = await awsAdapter.getIotCredentials(userId);

      assertFailure(result);
      expect(result.error.message).toBe("Credentials failed");
    });
  });

  describe("invokeLambda", () => {
    it("should delegate to AwsLambdaService.invoke and return a success result", async () => {
      const mockResponse = {
        statusCode: 200,
        payload: { status: "success", results: [] },
      };

      vi.spyOn(awsLambdaService, "invoke").mockResolvedValue(success(mockResponse));

      const result = await awsAdapter.invokeLambda("my-function", { data: "test" });

      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(awsLambdaService.invoke).toHaveBeenCalledWith({
        functionName: "my-function",
        payload: { data: "test" },
      });
      expect(result.isSuccess()).toBe(true);
    });

    it("should propagate failure from AwsLambdaService", async () => {
      vi.spyOn(awsLambdaService, "invoke").mockResolvedValue(
        failure(AppError.internal("Lambda timeout")),
      );

      const result = await awsAdapter.invokeLambda("my-function", {});

      expect(result.isFailure()).toBe(true);
    });

    it("forwards a local endpoint so the invoke reaches the container instead of AWS", async () => {
      const invoke = vi
        .spyOn(awsLambdaService, "invoke")
        .mockResolvedValue(success({ statusCode: 200, payload: {} }));

      await awsAdapter.invokeLambda("function", { script: "submit({})" }, "http://localhost:9004");

      expect(invoke).toHaveBeenCalledWith({
        functionName: "function",
        payload: { script: "submit({})" },
        endpoint: "http://localhost:9004",
      });
    });
  });

  describe("getCalibrationSandboxEndpoint", () => {
    it("returns the local container endpoint when one is configured", () => {
      vi.spyOn(awsConfigService, "lambdaConfig", "get").mockReturnValue({
        ...awsConfigService.lambdaConfig,
        calibrationSandboxEndpoint: "http://localhost:9004",
      });

      expect(awsAdapter.getCalibrationSandboxEndpoint()).toBe("http://localhost:9004");
    });

    it("returns undefined when unset, so the invoke goes to AWS", () => {
      vi.spyOn(awsConfigService, "lambdaConfig", "get").mockReturnValue({
        ...awsConfigService.lambdaConfig,
        calibrationSandboxEndpoint: "",
      });

      expect(awsAdapter.getCalibrationSandboxEndpoint()).toBeUndefined();
    });
  });

  describe("getCalibrationSandboxFunctionName", () => {
    it("returns the configured function name", () => {
      vi.spyOn(awsConfigService, "lambdaConfig", "get").mockReturnValue({
        ...awsConfigService.lambdaConfig,
        calibrationSandboxFunctionName: "calibration-sandbox",
      });

      expect(awsAdapter.getCalibrationSandboxFunctionName()).toBe("calibration-sandbox");
    });
  });

  describe("getIotUploadUrl", () => {
    it("delegates to AwsS3Service and returns the upload URL on success", async () => {
      const mockUploadUrl: IotUploadUrl = {
        uploadUrl: "https://s3.amazonaws.com/bucket/large-iot/exp-123/uuid.json?signed=1",
        key: "large-iot/exp-123/uuid.json",
        expiresAt: new Date("2026-05-21T00:00:00Z"),
      };

      vi.spyOn(awsS3Service, "getIotUploadUrl").mockResolvedValue(success(mockUploadUrl));

      const result = await awsAdapter.getIotUploadUrl("exp-123");

      assertSuccess(result);
      expect(result.value).toEqual(mockUploadUrl);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(awsS3Service.getIotUploadUrl).toHaveBeenCalledWith("exp-123");
    });

    it("propagates failure from AwsS3Service", async () => {
      const error = AppError.internal("S3 presign failed", ErrorCodes.AWS_S3_PRESIGN_FAILED);

      vi.spyOn(awsS3Service, "getIotUploadUrl").mockResolvedValue(failure(error));

      const result = await awsAdapter.getIotUploadUrl("exp-123");

      assertFailure(result);
      expect(result.error.message).toBe("S3 presign failed");
      expect(result.error.code).toBe(ErrorCodes.AWS_S3_PRESIGN_FAILED);
    });
  });

  describe("export objects", () => {
    it("delegates signing an export part to AwsS3Service", async () => {
      const signed = { url: "https://s3.test/part", expiresAt: new Date("2026-10-19T14:00:00Z") };
      vi.spyOn(awsS3Service, "getExportDownloadUrl").mockResolvedValue(success(signed));

      const result = await awsAdapter.getExportDownloadUrl(
        "exports/e/t/csv/x/part",
        "trial.csv.gz",
      );

      assertSuccess(result);
      expect(result.value).toEqual(signed);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(awsS3Service.getExportDownloadUrl).toHaveBeenCalledWith(
        "exports/e/t/csv/x/part",
        "trial.csv.gz",
      );
    });

    it("delegates reading an export object to AwsS3Service", async () => {
      vi.spyOn(awsS3Service, "readExportObject").mockResolvedValue(success("{}"));

      const result = await awsAdapter.readExportObject("exports/e/t/csv/x/manifest.json");

      assertSuccess(result);
      expect(result.value).toBe("{}");
    });
  });

  describe("createThing", () => {
    const input = {
      thingName: "AMBYTE_E8:F6:0A:B1:1D:D4",
      attributes: { serialNumber: "E8:F6:0A:B1:1D:D4", deviceType: "ambyte" },
    };

    it("delegates to AwsIotService and returns the created thing on success", async () => {
      const created = { thingName: input.thingName, thingArn: "arn:aws:iot:thing/x" };
      vi.spyOn(awsIotService, "createThing").mockResolvedValue(success(created));

      const result = await awsAdapter.createThing(input);

      assertSuccess(result);
      expect(result.value).toEqual(created);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(awsIotService.createThing).toHaveBeenCalledWith(input);
    });

    it("propagates failure from AwsIotService", async () => {
      const error = AppError.internal("create failed", ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
      vi.spyOn(awsIotService, "createThing").mockResolvedValue(failure(error));

      const result = await awsAdapter.createThing(input);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_CREATE_THING_FAILED);
    });
  });

  describe("deleteThing", () => {
    it("delegates to AwsIotService and returns success", async () => {
      vi.spyOn(awsIotService, "deleteThing").mockResolvedValue(success(undefined));

      const result = await awsAdapter.deleteThing("AMBYTE_E8:F6:0A:B1:1D:D4");

      assertSuccess(result);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(awsIotService.deleteThing).toHaveBeenCalledWith("AMBYTE_E8:F6:0A:B1:1D:D4");
    });

    it("propagates failure from AwsIotService", async () => {
      const error = AppError.internal("delete failed", ErrorCodes.AWS_IOT_DELETE_THING_FAILED);
      vi.spyOn(awsIotService, "deleteThing").mockResolvedValue(failure(error));

      const result = await awsAdapter.deleteThing("missing");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DELETE_THING_FAILED);
    });
  });

  describe("createDeviceCertificate", () => {
    it("delegates to AwsIotService.createKeysAndCertificate", async () => {
      const cert = {
        certificateId: "c1",
        certificateArn: "arn:c1",
        certificatePem: "PEM",
        publicKey: "PUB",
        privateKey: "KEY",
      };
      vi.spyOn(awsIotService, "createKeysAndCertificate").mockResolvedValue(success(cert));

      const result = await awsAdapter.createDeviceCertificate();

      assertSuccess(result);
      expect(result.value).toEqual(cert);
    });
  });

  describe("attachThingPrincipal", () => {
    it("delegates to AwsIotService and returns success", async () => {
      const spy = vi
        .spyOn(awsIotService, "attachThingPrincipal")
        .mockResolvedValue(success(undefined));

      const result = await awsAdapter.attachThingPrincipal("thing-1", "arn:cert");

      assertSuccess(result);
      expect(spy).toHaveBeenCalledWith("thing-1", "arn:cert");
    });

    it("propagates failure from AwsIotService", async () => {
      const error = AppError.internal("attach failed", ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED);
      vi.spyOn(awsIotService, "attachThingPrincipal").mockResolvedValue(failure(error));

      const result = await awsAdapter.attachThingPrincipal("thing-1", "arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED);
    });
  });

  describe("detachThingPrincipal", () => {
    it("delegates to AwsIotService and returns success", async () => {
      const spy = vi
        .spyOn(awsIotService, "detachThingPrincipal")
        .mockResolvedValue(success(undefined));

      const result = await awsAdapter.detachThingPrincipal("thing-1", "arn:cert");

      assertSuccess(result);
      expect(spy).toHaveBeenCalledWith("thing-1", "arn:cert");
    });

    it("propagates failure from AwsIotService", async () => {
      const error = AppError.internal("detach failed", ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED);
      vi.spyOn(awsIotService, "detachThingPrincipal").mockResolvedValue(failure(error));

      const result = await awsAdapter.detachThingPrincipal("thing-1", "arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_PRINCIPAL_FAILED);
    });
  });

  describe("attachDevicePolicies", () => {
    it("attaches every configured policy to the certificate", async () => {
      const attachSpy = vi
        .spyOn(awsIotService, "attachPolicy")
        .mockResolvedValue(success(undefined));

      const result = await awsAdapter.attachDevicePolicies("arn:cert");

      assertSuccess(result);
      for (const policyName of awsConfigService.iotPolicyNames) {
        expect(attachSpy).toHaveBeenCalledWith(policyName, "arn:cert");
      }
    });

    it("also attaches the Jobs policy, which Cognito identities never receive", async () => {
      const attachSpy = vi
        .spyOn(awsIotService, "attachPolicy")
        .mockResolvedValue(success(undefined));
      vi.spyOn(awsConfigService, "iotJobsPolicyName", "get").mockReturnValue("jobs-policy");

      const result = await awsAdapter.attachDevicePolicies("arn:cert");

      assertSuccess(result);
      expect(attachSpy).toHaveBeenCalledWith("jobs-policy", "arn:cert");
      expect(attachSpy).toHaveBeenCalledTimes(awsConfigService.iotPolicyNames.length + 1);
    });

    it("stops and propagates the first policy attachment failure", async () => {
      const error = AppError.internal(
        "attach failed",
        ErrorCodes.AWS_IOT_ATTACH_CERT_POLICY_FAILED,
      );
      const attachSpy = vi.spyOn(awsIotService, "attachPolicy").mockResolvedValue(failure(error));

      const result = await awsAdapter.attachDevicePolicies("arn:cert");

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_ATTACH_CERT_POLICY_FAILED);
      expect(attachSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("jobs policy", () => {
    it("attaches the jobs policy alone", async () => {
      const attachSpy = vi
        .spyOn(awsIotService, "attachPolicy")
        .mockResolvedValue(success(undefined));

      const result = await awsAdapter.attachJobsPolicy("arn:cert");

      assertSuccess(result);
      expect(attachSpy).toHaveBeenCalledExactlyOnceWith(
        awsConfigService.iotJobsPolicyName,
        "arn:cert",
      );
    });

    it("lists what carries the jobs policy", async () => {
      const listSpy = vi
        .spyOn(awsIotService, "listPolicyTargets")
        .mockResolvedValue(success(["arn:cert"]));

      const result = await awsAdapter.listJobsPolicyTargets();

      assertSuccess(result);
      expect(result.value).toEqual(["arn:cert"]);
      expect(listSpy).toHaveBeenCalledExactlyOnceWith(awsConfigService.iotJobsPolicyName);
    });
  });

  describe("device jobs", () => {
    it("passes every job call on to AwsIotService", async () => {
      const input = {
        jobId: "j",
        targets: ["arn:thing"],
        document: { operation: "firmware-update" },
        description: "d",
        maximumPerMinute: 5,
        abort: { failedPercentage: 25, minimumExecuted: 5 },
        inProgressTimeoutMinutes: 60,
      };
      const error = AppError.internal("down", ErrorCodes.AWS_IOT_READ_JOB_FAILED);
      const createJob = vi.spyOn(awsIotService, "createJob").mockResolvedValue(success(undefined));
      const describeJob = vi.spyOn(awsIotService, "describeJob").mockResolvedValue(failure(error));
      const getJobDocument = vi
        .spyOn(awsIotService, "getJobDocument")
        .mockResolvedValue(success("{}"));
      const listJobExecutions = vi
        .spyOn(awsIotService, "listJobExecutions")
        .mockResolvedValue(success([]));
      const describeJobExecution = vi
        .spyOn(awsIotService, "describeJobExecution")
        .mockResolvedValue(failure(error));
      const cancelJob = vi.spyOn(awsIotService, "cancelJob").mockResolvedValue(success(undefined));
      const cancelJobExecution = vi
        .spyOn(awsIotService, "cancelJobExecution")
        .mockResolvedValue(success(undefined));

      assertSuccess(await awsAdapter.createJob(input));
      assertFailure(await awsAdapter.describeJob("j"));
      assertSuccess(await awsAdapter.getJobDocument("j"));
      assertSuccess(await awsAdapter.listJobExecutions("j"));
      assertFailure(await awsAdapter.describeJobExecution("j", "thing"));
      assertSuccess(await awsAdapter.cancelJob("j", "why"));
      assertSuccess(await awsAdapter.cancelJobExecution("j", "thing"));

      expect(createJob).toHaveBeenCalledExactlyOnceWith(input);
      expect(describeJob).toHaveBeenCalledExactlyOnceWith("j");
      expect(getJobDocument).toHaveBeenCalledExactlyOnceWith("j");
      expect(listJobExecutions).toHaveBeenCalledExactlyOnceWith("j");
      expect(describeJobExecution).toHaveBeenCalledExactlyOnceWith("j", "thing");
      expect(cancelJob).toHaveBeenCalledExactlyOnceWith("j", "why");
      expect(cancelJobExecution).toHaveBeenCalledExactlyOnceWith("j", "thing");
    });

    it("passes a firmware image on to AwsS3Service", async () => {
      const image = {
        family: "ambyte" as const,
        tag: "v2.25.1",
        sha256: "a".repeat(64),
        asset: "firmware.bin",
        body: new Uint8Array(),
      };
      const stored = { key: "k", url: "https://s3.test/k" };
      const putSpy = vi.spyOn(awsS3Service, "putFirmwareImage").mockResolvedValue(success(stored));

      const result = await awsAdapter.putFirmwareImage(image);

      assertSuccess(result);
      expect(result.value).toEqual(stored);
      expect(putSpy).toHaveBeenCalledExactlyOnceWith(image);
    });
  });

  describe("setCertificateStatus", () => {
    it("delegates to AwsIotService.updateCertificateStatus", async () => {
      const spy = vi
        .spyOn(awsIotService, "updateCertificateStatus")
        .mockResolvedValue(success(undefined));

      const result = await awsAdapter.setCertificateStatus("cert-1", "REVOKED");

      assertSuccess(result);
      expect(spy).toHaveBeenCalledWith("cert-1", "REVOKED");
    });
  });

  describe("getFunctionNameForLanguage", () => {
    it("should return the python function name for 'python'", () => {
      const name = awsAdapter.getFunctionNameForLanguage("python");
      expect(name).toBe(awsConfigService.lambdaConfig.macroSandboxPythonFunctionName);
    });

    it("should return the javascript function name for 'javascript'", () => {
      const name = awsAdapter.getFunctionNameForLanguage("javascript");
      expect(name).toBe(awsConfigService.lambdaConfig.macroSandboxJavascriptFunctionName);
    });

    it("should return the R function name for 'r'", () => {
      const name = awsAdapter.getFunctionNameForLanguage("r");
      expect(name).toBe(awsConfigService.lambdaConfig.macroSandboxRFunctionName);
    });

    it("should throw for an unsupported language", () => {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      expect(() => awsAdapter.getFunctionNameForLanguage("ruby" as any)).toThrow(
        "No Lambda function configured for language: ruby",
      );
    });
  });

  describe("getIotDataEndpoint", () => {
    it("delegates to AwsIotService and returns the endpoint", async () => {
      const endpoint = "abc123-ats.iot.eu-central-1.amazonaws.com";
      vi.spyOn(awsIotService, "describeDataEndpoint").mockResolvedValue(success(endpoint));

      const result = await awsAdapter.getIotDataEndpoint();

      assertSuccess(result);
      expect(result.value).toBe(endpoint);
    });

    it("propagates failure from AwsIotService", async () => {
      const error = AppError.internal(
        "describe failed",
        ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED,
      );
      vi.spyOn(awsIotService, "describeDataEndpoint").mockResolvedValue(failure(error));

      const result = await awsAdapter.getIotDataEndpoint();

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_DESCRIBE_ENDPOINT_FAILED);
    });
  });

  describe("searchThingsConnectivity", () => {
    it("delegates to AwsIotService and returns the connectivity map", async () => {
      const connectivity = new Map([
        ["AMBYTE_A", { thingName: "AMBYTE_A", connected: true, lastSeenAt: null }],
      ]);
      vi.spyOn(awsIotService, "searchThingsConnectivity").mockResolvedValue(success(connectivity));

      const result = await awsAdapter.searchThingsConnectivity(["AMBYTE_A"]);

      assertSuccess(result);
      expect(result.value).toBe(connectivity);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(awsIotService.searchThingsConnectivity).toHaveBeenCalledWith(["AMBYTE_A"]);
    });

    it("propagates failure from AwsIotService", async () => {
      const error = AppError.internal("index down", ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
      vi.spyOn(awsIotService, "searchThingsConnectivity").mockResolvedValue(failure(error));

      const result = await awsAdapter.searchThingsConnectivity(["AMBYTE_A"]);

      assertFailure(result);
      expect(result.error.code).toBe(ErrorCodes.AWS_IOT_SEARCH_INDEX_FAILED);
    });
  });
});
