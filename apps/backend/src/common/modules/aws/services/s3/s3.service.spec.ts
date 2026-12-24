import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Test } from "@nestjs/testing";
import { mockClient } from "aws-sdk-client-mock";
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

describe("AwsS3Service images", () => {
  const LOCAL = "http://localhost:9005";
  const image = {
    key: "avatars/a/1.webp",
    body: Buffer.from("webp"),
    contentType: "image/webp",
    cacheControl: "public, max-age=300",
  };

  async function imagesService(endpoint = ""): Promise<AwsS3Service> {
    const module = await Test.createTestingModule({
      providers: [
        AwsS3Service,
        {
          provide: AwsConfigService,
          useValue: {
            region: "eu-central-1",
            imagesConfig: { bucketName: "test-images", endpoint },
          },
        },
      ],
    }).compile();
    return module.get(AwsS3Service);
  }

  function clientBehind(callIndex: number): S3Client {
    const client: unknown = s3Mock.calls()[callIndex].thisValue;
    if (!(client instanceof S3Client)) {
      throw new Error("The command was not sent through an S3Client");
    }
    return client;
  }

  beforeEach(() => {
    s3Mock.reset();
    vi.stubEnv("AWS_ACCESS_KEY_ID", "machine-key");
    vi.stubEnv("AWS_SECRET_ACCESS_KEY", "machine-secret");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("writes an image to the image bucket with its type and cache line", async () => {
    s3Mock.on(PutObjectCommand).resolves({});
    const service = await imagesService();

    assertSuccess(await service.putImage(image));

    expect(s3Mock.commandCalls(PutObjectCommand)[0].args[0].input).toEqual({
      Bucket: "test-images",
      Key: "avatars/a/1.webp",
      Body: image.body,
      ContentType: "image/webp",
      CacheControl: "public, max-age=300",
    });
  });

  it("deletes an image from the image bucket", async () => {
    s3Mock.on(DeleteObjectCommand).resolves({});
    const service = await imagesService();

    assertSuccess(await service.deleteImage("avatars/a/1.webp"));

    expect(s3Mock.commandCalls(DeleteObjectCommand)[0].args[0].input).toEqual({
      Bucket: "test-images",
      Key: "avatars/a/1.webp",
    });
  });

  it("lists the images under a prefix, following every page", async () => {
    s3Mock
      .on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [{ Key: "avatars/a/1.webp" }, { Key: "avatars/a/2.webp" }],
        NextContinuationToken: "page-2",
      })
      .resolvesOnce({ Contents: [{ Key: "avatars/a/3.webp" }] });
    const service = await imagesService();

    const result = await service.listImages("avatars/a/");

    assertSuccess(result);
    expect(result.value).toEqual(["avatars/a/1.webp", "avatars/a/2.webp", "avatars/a/3.webp"]);
    expect(s3Mock.commandCalls(ListObjectsV2Command).map((call) => call.args[0].input)).toEqual([
      { Bucket: "test-images", Prefix: "avatars/a/", ContinuationToken: undefined },
      { Bucket: "test-images", Prefix: "avatars/a/", ContinuationToken: "page-2" },
    ]);
  });

  it("lists nothing under a prefix that holds no image", async () => {
    s3Mock.on(ListObjectsV2Command).resolves({ KeyCount: 0 });
    const service = await imagesService();

    const result = await service.listImages("avatars/a/");

    assertSuccess(result);
    expect(result.value).toEqual([]);
  });

  it("deletes many images in requests of at most a thousand", async () => {
    s3Mock.on(DeleteObjectsCommand).resolves({});
    const keys = Array.from({ length: 1001 }, (_, index) => `avatars/a/${index}.webp`);
    const service = await imagesService();

    assertSuccess(await service.deleteImages(keys));

    const sent = s3Mock.commandCalls(DeleteObjectsCommand).map((call) => call.args[0].input);
    expect(sent.map((input) => input.Bucket)).toEqual(["test-images", "test-images"]);
    expect(sent.map((input) => input.Delete?.Objects?.length)).toEqual([1000, 1]);
    expect(sent.flatMap((input) => input.Delete?.Objects?.map(({ Key }) => Key))).toEqual(keys);
  });

  it("sends nothing when there is no image to delete", async () => {
    const service = await imagesService();

    assertSuccess(await service.deleteImages([]));

    expect(s3Mock.calls()).toHaveLength(0);
  });

  it("fails when S3 answers but refuses some of the images", async () => {
    s3Mock.on(DeleteObjectsCommand).resolves({
      Errors: [{ Key: "avatars/a/2.webp", Code: "AccessDenied", Message: "Access Denied" }],
    });
    const service = await imagesService();

    const deleted = await service.deleteImages(["avatars/a/1.webp", "avatars/a/2.webp"]);

    assertFailure(deleted);
    expect(deleted.error.code).toBe("AWS_S3_DELETE_FAILED");
    expect(deleted.error.message).toBe("Image delete failed: 1 of 2 refused, AccessDenied");
  });

  it("reports a refused listing and a refused delete of many under their own codes", async () => {
    s3Mock.rejects(new Error("Access Denied"));
    const service = await imagesService();

    const listed = await service.listImages("avatars/a/");
    const deleted = await service.deleteImages([image.key]);

    assertFailure(listed);
    expect(listed.error.code).toBe("AWS_S3_LIST_FAILED");
    expect(listed.error.message).toBe("Image list failed: Access Denied");
    assertFailure(deleted);
    expect(deleted.error.code).toBe("AWS_S3_DELETE_FAILED");
    expect(deleted.error.message).toBe("Image delete failed: Access Denied");
  });

  it("reports a refused write and a refused delete under their own codes", async () => {
    s3Mock.rejects(new Error("Access Denied"));
    const service = await imagesService();

    const written = await service.putImage(image);
    const deleted = await service.deleteImage(image.key);

    assertFailure(written);
    expect(written.error.code).toBe("AWS_S3_WRITE_FAILED");
    expect(written.error.message).toBe("Image write failed: Access Denied");
    assertFailure(deleted);
    expect(deleted.error.code).toBe("AWS_S3_DELETE_FAILED");
    expect(deleted.error.message).toBe("Image delete failed: Access Denied");
  });

  it("names a refused connection, which has a code and no message", async () => {
    s3Mock.rejects(Object.assign(new AggregateError([]), { code: "ECONNREFUSED" }));
    const service = await imagesService(LOCAL);

    const written = await service.putImage(image);

    assertFailure(written);
    expect(written.error.message).toBe("Image write failed: ECONNREFUSED");
  });

  it("sends every call to a local endpoint, path-style, with placeholder credentials", async () => {
    s3Mock.resolves({});
    const service = await imagesService(LOCAL);

    await service.putImage(image);
    await service.deleteImage(image.key);
    await service.listImages("avatars/a/");
    await service.deleteImages([image.key]);

    const client = clientBehind(0);
    expect([clientBehind(1), clientBehind(2), clientBehind(3)]).toEqual([client, client, client]);
    await expect(client.config.endpoint?.()).resolves.toEqual(
      expect.objectContaining({ hostname: "localhost", port: 9005 }),
    );
    expect(client.config.forcePathStyle).toBe(true);
    await expect(client.config.credentials()).resolves.toEqual(
      expect.objectContaining({ accessKeyId: "local", secretAccessKey: "local" }),
    );
  });

  it("uses the machine's own credentials when no endpoint is set", async () => {
    s3Mock.resolves({});
    const service = await imagesService();

    await service.putImage(image);

    await expect(clientBehind(0).config.credentials()).resolves.toEqual(
      expect.objectContaining({ accessKeyId: "machine-key" }),
    );
  });
});
