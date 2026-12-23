import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { ConfigType } from "@nestjs/config";

import { TestHarness } from "../../../../../test/test-harness";
import type awsConfig from "../../../../config/aws.config";
import { AwsConfigService } from "./config.service";

describe("AwsConfigService", () => {
  const testApp = TestHarness.App;
  let service: AwsConfigService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    service = testApp.module.get(AwsConfigService);
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("getter methods", () => {
    it("should return the correct region", () => {
      expect(service.region).toBe(process.env.AWS_REGION);
    });

    it("should return the correct placeIndexName", () => {
      expect(service.placeIndexName).toBe(process.env.AWS_LOCATION_PLACE_INDEX_NAME);
    });

    it("should return the correct cognitoIdentityPoolId", () => {
      expect(service.cognitoIdentityPoolId).toBe(process.env.AWS_COGNITO_IDENTITY_POOL_ID);
    });

    it("should return the correct cognitoDeveloperProviderName", () => {
      expect(service.cognitoDeveloperProviderName).toBe(
        process.env.AWS_COGNITO_DEVELOPER_PROVIDER_NAME,
      );
    });

    it("should return the correct iotPolicyNames", () => {
      expect(service.iotPolicyNames).toEqual(
        process.env.AWS_IOT_POLICY_NAMES?.split(",")
          .map((name) => name.trim())
          .filter(Boolean),
      );
    });

    it("should return the correct iotJobsPolicyName", () => {
      expect(service.iotJobsPolicyName).toBe(process.env.AWS_IOT_JOBS_POLICY_NAME);
    });

    it("should return the correct deviceThingTypeName", () => {
      expect(service.deviceThingTypeName).toBe(process.env.AWS_IOT_DEVICE_THING_TYPE_NAME);
    });

    it("should return the correct deviceThingGroupName", () => {
      expect(service.deviceThingGroupName).toBe(process.env.AWS_IOT_DEVICE_THING_GROUP_NAME);
    });

    it("reads the calibration sandbox function name and leaves the endpoint empty when unset", () => {
      expect(service.lambdaConfig.calibrationSandboxFunctionName).toBe(
        process.env.AWS_LAMBDA_CALIBRATION_SANDBOX_FUNCTION_NAME,
      );
      expect(service.lambdaConfig.calibrationSandboxEndpoint).toBe("");
    });
  });

  describe("config validation", () => {
    it("rejects a calibration sandbox endpoint that is not a URL", () => {
      const aws = testApp.module.get(ConfigService).get<ConfigType<typeof awsConfig>>("aws");
      if (!aws) {
        throw new Error("The aws configuration namespace is not loaded");
      }
      const withBadEndpoint = new ConfigService({
        aws: { ...aws, lambda: { ...aws.lambda, calibrationSandboxEndpoint: "not-a-url" } },
      });

      expect(() => new AwsConfigService(withBadEndpoint)).toThrow(
        "AWS configuration validation failed",
      );
    });

    // The deployed task definitions never set the endpoint, and .env.test sets it to an
    // empty string, which is why nothing else notices a read that throws on absence.
    it("boots with the calibration sandbox endpoint absent, not merely empty", () => {
      const aws = testApp.module.get(ConfigService).get<ConfigType<typeof awsConfig>>("aws");
      if (!aws) {
        throw new Error("The aws configuration namespace is not loaded");
      }
      const { calibrationSandboxEndpoint: _endpoint, ...lambda } = aws.lambda;
      const withoutEndpoint = new ConfigService({ aws: { ...aws, lambda } });

      const service = new AwsConfigService(withoutEndpoint);

      expect(service.lambdaConfig.calibrationSandboxEndpoint).toBe("");
    });

    it("should throw error for invalid config during construction", () => {
      // Create a mock ConfigService that returns invalid data
      const configService = testApp.module.get(ConfigService);
      const getOrThrowSpy = vi
        .spyOn(configService, "getOrThrow")
        .mockImplementation((key: string) => {
          if (key === "aws.region") {
            return "";
          }
        });

      expect(() => new AwsConfigService(configService)).toThrow(
        "AWS configuration validation failed",
      );

      getOrThrowSpy.mockRestore();
    });
  });

  describe("images", () => {
    const BUCKET = "test-images";
    const BASE = "https://images.test.org";

    function configWith(images: Record<string, string | boolean> | undefined): AwsConfigService {
      const aws = testApp.module.get(ConfigService).get<ConfigType<typeof awsConfig>>("aws");
      if (!aws) {
        throw new Error("The aws configuration namespace is not loaded");
      }
      return new AwsConfigService(new ConfigService({ aws: { ...aws, images } }));
    }

    function warnings() {
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      return () => warn.mock.calls.map(([line]) => (line as { msg: string }).msg);
    }

    it("holds every setting, and the public address without its trailing slash", () => {
      const messages = warnings();

      const { imagesConfig } = configWith({
        bucketName: BUCKET,
        baseUrl: `${BASE}/`,
        cloudfrontDistributionId: "E123",
        selfCheckEnabled: true,
      });

      expect(imagesConfig).toEqual({
        bucketName: BUCKET,
        baseUrl: BASE,
        cloudfrontDistributionId: "E123",
        endpoint: "",
        selfCheckEnabled: true,
      });
      expect(messages()).toEqual([]);
    });

    it.each([
      ["absent", undefined],
      ["blank", { bucketName: "", baseUrl: " " }],
    ])("boots with the settings %s, and says once that the store is off", (_, images) => {
      const messages = warnings();

      const { imagesConfig } = configWith(images);

      expect(imagesConfig).toEqual({
        bucketName: "",
        baseUrl: "",
        cloudfrontDistributionId: "",
        endpoint: "",
        selfCheckEnabled: false,
      });
      expect(messages()).toEqual([expect.stringContaining("The image store is off")]);
    });

    it.each([
      ["IMAGES_BASE_URL is missing", { bucketName: BUCKET }],
      ["AWS_IMAGES_BUCKET_NAME is missing", { baseUrl: BASE }],
    ])("refuses half a configuration: %s", (message, images) => {
      vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      expect(() => configWith(images)).toThrow(message);
    });

    it("refuses a public address that is not http", () => {
      vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);

      expect(() => configWith({ bucketName: BUCKET, baseUrl: "data:text/html,x" })).toThrow(
        "AWS configuration validation failed",
      );
    });

    it("warns at start when images go to a local endpoint", () => {
      const messages = warnings();

      configWith({
        bucketName: BUCKET,
        baseUrl: BASE,
        endpoint: "http://localhost:9005",
      });

      expect(messages()).toEqual(["Uploaded images go to a local endpoint"]);
    });

    describe("without a CDN distribution to clear on a delete", () => {
      const store = { bucketName: BUCKET, baseUrl: BASE };

      it("warns once, and names the setting", () => {
        const messages = warnings();

        configWith(store);

        expect(messages()).toEqual([
          expect.stringMatching(/not cleared from the CDN.*AWS_IMAGES_CLOUDFRONT_DISTRIBUTION_ID/),
        ]);
      });

      it.each([
        ["the images go to a local endpoint", { ...store, endpoint: "http://localhost:9005" }],
        ["the store is off", { bucketName: "", baseUrl: "" }],
        ["the distribution is set", { ...store, cloudfrontDistributionId: "E123" }],
      ])("does not warn when %s", (_, images) => {
        const messages = warnings();

        configWith(images);

        expect(messages()).not.toContainEqual(expect.stringContaining("not cleared from the CDN"));
      });
    });
  });
});
