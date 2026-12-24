import { GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Test } from "@nestjs/testing";
import { mockClient } from "aws-sdk-client-mock";
import nock from "nock";
import { createHash } from "node:crypto";
import { Readable } from "stream";

import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { AwsConfigService } from "../config/config.service";
import { AwsS3Service } from "./s3.service";

const s3Mock = mockClient(S3Client);

const exportsConfig = {
  region: "eu-central-1",
  s3Config: {
    iotArchiveBucketName: "test-iot-archive-bucket",
    largeIotBucketName: "test-large-iot-bucket",
    dataExportsBucketName: "test-data-exports-bucket",
  },
};

/** Records what it was asked to sign instead of signing, which needs credentials. */
class RecordingSignerS3Service extends AwsS3Service {
  readonly signed: { command: GetObjectCommand; expiresIn: number | undefined }[] = [];
  credentialsExpiry: Date | undefined = undefined;

  protected override createSignedUrl(
    command: PutObjectCommand | GetObjectCommand,
    expiresIn?: number,
  ) {
    if (command instanceof GetObjectCommand) {
      this.signed.push({ command, expiresIn });
    }
    return Promise.resolve("https://test-data-exports-bucket.s3.test/signed");
  }

  protected override signingCredentialsExpiry() {
    return Promise.resolve(this.credentialsExpiry);
  }
}

/** An S3 object body as the SDK hands it back: a stream that can also read itself whole. */
function objectBody(text: string) {
  const bytes = Buffer.from(text);
  return Object.assign(Readable.from([bytes]), {
    transformToString: () => Promise.resolve(text),
    transformToByteArray: () => Promise.resolve(new Uint8Array(bytes)),
    transformToWebStream: () => new ReadableStream(),
  });
}

async function exportsService(): Promise<RecordingSignerS3Service> {
  const module = await Test.createTestingModule({
    providers: [RecordingSignerS3Service, { provide: AwsConfigService, useValue: exportsConfig }],
  }).compile();
  return module.get(RecordingSignerS3Service);
}

describe("AwsS3Service", () => {
  let service: AwsS3Service;

  const mockAwsConfig = {
    region: "eu-central-1",
    s3Config: {
      iotArchiveBucketName: "test-iot-archive-bucket",
      largeIotBucketName: "test-large-iot-bucket",
    },
  } as unknown as AwsConfigService;

  beforeEach(() => {
    service = new AwsS3Service(mockAwsConfig);
  });

  describe("getIotUploadUrl", () => {
    it("returns a presigned upload URL with key and expiry", async () => {
      const mockUrl = "https://s3.amazonaws.com/bucket/large-iot/exp-123/uuid.json?signed=1";
      vi.spyOn(service as any, "createSignedUrl").mockResolvedValue(mockUrl);

      const result = await service.getIotUploadUrl("exp-123");

      assertSuccess(result);
      expect(result.value.uploadUrl).toBe(mockUrl);
      expect(result.value.key).toMatch(/^large-iot\/exp-123\/.+\.json$/);
      expect(result.value.expiresAt).toBeInstanceOf(Date);
      expect(result.value.expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it("passes correct bucket, key prefix, and content type to PutObjectCommand", async () => {
      const spy = vi.spyOn(service as any, "createSignedUrl").mockResolvedValue("https://mock-url");

      await service.getIotUploadUrl("experiment-abc");

      const [command] = spy.mock.calls[0] as [PutObjectCommand];
      expect(command.input.Bucket).toBe("test-large-iot-bucket");
      expect(command.input.Key).toMatch(/^large-iot\/experiment-abc\/.+\.json$/);
      expect(command.input.ContentType).toBe("application/json");
    });

    it("returns failure with AWS_S3_PRESIGN_FAILED when createSignedUrl throws", async () => {
      vi.spyOn(service as any, "createSignedUrl").mockRejectedValue(
        new Error("Credentials expired"),
      );

      const result = await service.getIotUploadUrl("exp-123");

      assertFailure(result);
      expect(result.error.message).toBe("Credentials expired");
      expect(result.error.code).toBe("AWS_S3_PRESIGN_FAILED");
    });

    it("wraps non-Error throws into a failure with AWS_S3_PRESIGN_FAILED", async () => {
      vi.spyOn(service as any, "createSignedUrl").mockRejectedValue("something unexpected");

      const result = await service.getIotUploadUrl("exp-123");

      assertFailure(result);
      expect(result.error.message).toBe("Unknown error");
      expect(result.error.code).toBe("AWS_S3_PRESIGN_FAILED");
    });
  });
});

describe("AwsS3Service export objects", () => {
  beforeEach(() => {
    s3Mock.reset();
  });

  describe("getExportDownloadUrl", () => {
    it("signs a download of the export file under the name the browser saves it as", async () => {
      const service = await exportsService();

      const result = await service.getExportDownloadUrl(
        "exports/e/raw_data/csv/x/part-00000.csv.gz",
        "trial_raw-data_20261019_133841_part-1-of-2.csv.gz",
      );

      assertSuccess(result);
      expect(result.value.url).toBe("https://test-data-exports-bucket.s3.test/signed");
      expect(result.value.expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
      expect(service.signed.map(({ command }) => command.input)).toEqual([
        {
          Bucket: "test-data-exports-bucket",
          Key: "exports/e/raw_data/csv/x/part-00000.csv.gz",
          ResponseContentDisposition:
            'attachment; filename="trial_raw-data_20261019_133841_part-1-of-2.csv.gz"',
        },
      ]);
      expect(service.signed[0].expiresIn).toBe(3600);
    });

    it("reports when the signing credentials expire if that comes before the link's own expiry", async () => {
      const service = await exportsService();
      service.credentialsExpiry = new Date(Date.now() + 6 * 60_000);

      const result = await service.getExportDownloadUrl(
        "exports/e/raw_data/csv/x/part",
        "a.csv.gz",
      );

      assertSuccess(result);
      expect(result.value.expiresAt).toEqual(service.credentialsExpiry);
    });
  });

  describe("readExportObject", () => {
    it("returns the object's text", async () => {
      s3Mock.on(GetObjectCommand).resolves({ Body: objectBody('{"rowCount": 3}') });
      const service = await exportsService();

      const result = await service.readExportObject("exports/e/raw_data/csv/x/manifest.json");

      assertSuccess(result);
      expect(result.value).toBe('{"rowCount": 3}');
      expect(s3Mock.commandCalls(GetObjectCommand)[0].args[0].input).toEqual({
        Bucket: "test-data-exports-bucket",
        Key: "exports/e/raw_data/csv/x/manifest.json",
      });
    });

    it("returns null for an object that was never written", async () => {
      s3Mock
        .on(GetObjectCommand)
        .rejects(new NoSuchKey({ message: "The specified key does not exist.", $metadata: {} }));
      const service = await exportsService();

      const result = await service.readExportObject("exports/e/raw_data/csv/x/manifest.json");

      assertSuccess(result);
      expect(result.value).toBeNull();
    });

    it("fails with AWS_S3_READ_FAILED when the bucket refuses the read", async () => {
      s3Mock.on(GetObjectCommand).rejects(new Error("Access Denied"));
      const service = await exportsService();

      const result = await service.readExportObject("exports/e/raw_data/csv/x/manifest.json");

      assertFailure(result);
      expect(result.error.code).toBe("AWS_S3_READ_FAILED");
      expect(result.error.message).toBe("Access Denied");
    });
  });
});

describe("AwsS3Service firmware store", () => {
  const LOCAL = "http://localhost:8930";
  const body = new TextEncoder().encode("an Ambyte image");
  const sha256 = createHash("sha256").update(body).digest("hex");
  const image = { family: "ambyte" as const, tag: "v2.25.1", sha256, asset: "firmware.bin", body };
  const key = `ambyte/v2.25.1/${sha256}/firmware.bin`;

  async function firmwareService(firmwareStoreEndpoint: string): Promise<AwsS3Service> {
    const module = await Test.createTestingModule({
      providers: [
        AwsS3Service,
        {
          provide: AwsConfigService,
          useValue: {
            region: "eu-central-1",
            s3Config: { firmwareBucketName: "test-firmware-bucket", firmwareStoreEndpoint },
          },
        },
      ],
    }).compile();
    return module.get(AwsS3Service);
  }

  describe("with the client mocked", () => {
    beforeEach(() => {
      s3Mock.reset();
    });

    it("writes the image under its family, tag and digest, with the digest as checksum", async () => {
      s3Mock.on(PutObjectCommand).resolves({});
      const service = await firmwareService("");

      const result = await service.putFirmwareImage(image);

      assertSuccess(result);
      expect(result.value).toEqual({
        key,
        url: `https://s3.eu-central-1.amazonaws.com/test-firmware-bucket/${key}`,
      });
      expect(s3Mock.commandCalls(PutObjectCommand)[0].args[0].input).toEqual({
        Bucket: "test-firmware-bucket",
        Key: key,
        Body: body,
        ContentType: "application/octet-stream",
        ChecksumSHA256: createHash("sha256").update(body).digest("base64"),
      });
    });

    it.each([
      ["a tag that climbs out", { tag: "../minipar" }],
      ["a tag with a slash", { tag: "v1/v2" }],
      ["an empty tag", { tag: "" }],
      ["a file name with a slash", { asset: "a/firmware.bin" }],
      ["a file name that starts with a dot", { asset: ".." }],
      ["a digest that is no SHA-256", { sha256: "abc" }],
      ["a digest in capitals", { sha256: sha256.toUpperCase() }],
    ])("writes nothing for %s", async (_, change) => {
      const service = await firmwareService("");

      const result = await service.putFirmwareImage({ ...image, ...change });

      assertFailure(result);
      expect(result.error.statusCode).toBe(400);
      expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(0);
    });

    it("says so when nothing listens on a local endpoint", async () => {
      s3Mock.on(PutObjectCommand).rejects(Object.assign(new Error(""), { code: "ECONNREFUSED" }));
      const service = await firmwareService(LOCAL);

      const result = await service.putFirmwareImage(image);

      assertFailure(result);
      expect(result.error.message).toBe(
        `Firmware store endpoint ${LOCAL} refused the connection; is the local rig running?`,
      );
      expect(result.error.code).toBe("AWS_S3_WRITE_FAILED");
    });
  });

  describe("on the wire", () => {
    const requests: Record<string, string | string[] | undefined>[] = [];

    /** Answers as S3 does: it refuses a body that does not match the checksum sent with it. */
    function storeAnswering(): void {
      nock(LOCAL)
        .put(`/test-firmware-bucket/${key}`)
        .query(true)
        .reply(function (_uri, requestBody) {
          requests.push(this.req.headers);
          const bytes = typeof requestBody === "string" ? requestBody : "";
          const received = createHash("sha256").update(bytes).digest("base64");
          const isIntact = [this.req.headers["x-amz-checksum-sha256"]].flat()[0] === received;
          return isIntact
            ? [200, ""]
            : [400, "<Error><Code>BadDigest</Code><Message>The SHA256 differs</Message></Error>"];
        });
    }

    beforeAll(() => {
      s3Mock.restore();
    });

    beforeEach(() => {
      requests.length = 0;
      storeAnswering();
    });

    afterEach(() => {
      nock.cleanAll();
    });

    it("sends the digest with the bytes, to the local endpoint, with placeholder credentials", async () => {
      const service = await firmwareService(LOCAL);

      assertSuccess(await service.putFirmwareImage(image));

      expect(requests).toHaveLength(1);
      expect(String(requests[0].authorization)).toContain("Credential=local/");
    });

    it("fails when the store refuses bytes that differ from the digest", async () => {
      const service = await firmwareService(LOCAL);

      const result = await service.putFirmwareImage({
        ...image,
        body: new TextEncoder().encode("another image"),
      });

      assertFailure(result);
      expect(result.error.code).toBe("AWS_S3_WRITE_FAILED");
      expect(result.error.message).toBe("The SHA256 differs");
    });
  });
});
