import { CloudFrontClient, CreateInvalidationCommand } from "@aws-sdk/client-cloudfront";
import { Test } from "@nestjs/testing";
import { mockClient } from "aws-sdk-client-mock";

import { ErrorCodes } from "../../../../utils/error-codes";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import { AwsCloudFrontService } from "./cloudfront.service";

const cloudFrontMock = mockClient(CloudFrontClient);

describe("AwsCloudFrontService", () => {
  let service: AwsCloudFrontService;

  beforeEach(async () => {
    cloudFrontMock.reset();
    const module = await Test.createTestingModule({
      providers: [
        AwsCloudFrontService,
        { provide: AwsConfigService, useValue: { region: "eu-central-1" } },
      ],
    }).compile();
    service = module.get(AwsCloudFrontService);
  });

  it("asks the distribution to drop the paths, under a new reference each time", async () => {
    cloudFrontMock.on(CreateInvalidationCommand).resolves({});
    const request = { distributionId: "E123", paths: ["/avatars/a/1.webp", "/avatars/a/2.webp"] };

    assertSuccess(await service.invalidate(request));
    assertSuccess(await service.invalidate(request));

    const inputs = cloudFrontMock
      .commandCalls(CreateInvalidationCommand)
      .map((call) => call.args[0].input);
    expect(inputs[0].DistributionId).toBe("E123");
    expect(inputs[0].InvalidationBatch?.Paths).toEqual({ Quantity: 2, Items: request.paths });
    const [first, second] = inputs.map((input) => input.InvalidationBatch?.CallerReference);
    expect(first).toBeTruthy();
    expect(second).not.toBe(first);
  });

  it("reports a refused invalidation under its own code", async () => {
    cloudFrontMock.on(CreateInvalidationCommand).rejects(new Error("AccessDenied"));

    const result = await service.invalidate({ distributionId: "E123", paths: ["/a"] });

    assertFailure(result);
    expect(result.error.code).toBe(ErrorCodes.AWS_CLOUDFRONT_INVALIDATE_FAILED);
    expect(result.error.message).toBe("CloudFront invalidation failed: AccessDenied");
  });

  it("names a refused connection, which has a code and no message", async () => {
    cloudFrontMock.rejects(Object.assign(new AggregateError([]), { code: "ECONNREFUSED" }));

    const result = await service.invalidate({ distributionId: "E123", paths: ["/a"] });

    assertFailure(result);
    expect(result.error.message).toBe("CloudFront invalidation failed: ECONNREFUSED");
  });
});
