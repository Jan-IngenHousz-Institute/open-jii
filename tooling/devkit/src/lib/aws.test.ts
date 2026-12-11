import { CostExplorerClient, GetCostAndUsageCommand } from "@aws-sdk/client-cost-explorer";
import { KinesisClient, ListShardsCommand, PutRecordsCommand } from "@aws-sdk/client-kinesis";
import { GetObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { mockClient } from "aws-sdk-client-mock";
import { Agent } from "node:https";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";

import {
  billReaderConfig,
  createArchiveReader,
  createBillReader,
  createStreamWriter,
  streamWriterConfig,
} from "./aws.ts";

const s3 = mockClient(S3Client);
const kinesis = mockClient(KinesisClient);
const explorer = mockClient(CostExplorerClient);

afterEach(() => {
  s3.reset();
  kinesis.reset();
  explorer.reset();
});

/** An S3 object body as the SDK hands it back: a stream that can also read itself whole. */
function objectBody(bytes: Buffer) {
  return Object.assign(Readable.from([bytes]), {
    transformToString: () => Promise.resolve(bytes.toString("utf8")),
    transformToByteArray: () => Promise.resolve(new Uint8Array(bytes)),
    transformToWebStream: () => new ReadableStream(),
  });
}

describe("createArchiveReader", () => {
  const written = new Date("2026-10-07T12:00:00Z");
  const restoredUntil = new Date("2026-10-14T00:00:00Z");

  it("lists every page of a prefix, with the restore state of archived objects", async () => {
    s3.on(ListObjectsV2Command)
      .resolvesOnce({
        Contents: [
          { Key: "raw-iot/a.gz", LastModified: written },
          {
            Key: "raw-iot/b.gz",
            LastModified: written,
            StorageClass: "GLACIER",
            RestoreStatus: { IsRestoreInProgress: false, RestoreExpiryDate: restoredUntil },
          },
        ],
        NextContinuationToken: "page-2",
      })
      .resolvesOnce({
        Contents: [
          {
            Key: "raw-iot/c.gz",
            LastModified: written,
            StorageClass: "DEEP_ARCHIVE",
            RestoreStatus: { IsRestoreInProgress: true },
          },
        ],
      });

    const objects = await createArchiveReader("bucket", "openjii-dev").list("raw-iot/");

    expect(objects).toEqual([
      { key: "raw-iot/a.gz", lastModified: written, storageClass: "STANDARD", restoredUntil: null },
      { key: "raw-iot/b.gz", lastModified: written, storageClass: "GLACIER", restoredUntil },
      {
        key: "raw-iot/c.gz",
        lastModified: written,
        storageClass: "DEEP_ARCHIVE",
        restoredUntil: null,
      },
    ]);
    const calls = s3.commandCalls(ListObjectsV2Command).map((call) => call.args[0].input);
    expect(calls[1]).toEqual({
      Bucket: "bucket",
      Prefix: "raw-iot/",
      ContinuationToken: "page-2",
      OptionalObjectAttributes: ["RestoreStatus"],
    });
  });

  it("reads Firehose's gzipped objects and the error action's plain ones", async () => {
    s3.on(GetObjectCommand, { Key: "raw-iot/a.gz" })
      .resolves({ Body: objectBody(gzipSync(Buffer.from('{"a":1}\n{"a":2}'))) })
      .on(GetObjectCommand, { Key: "iot-rule-errors/b.json" })
      .resolves({ Body: objectBody(Buffer.from('{"b":1}')) });
    const reader = createArchiveReader("bucket", "openjii-dev");

    expect(await reader.read("raw-iot/a.gz")).toBe('{"a":1}\n{"a":2}');
    expect(await reader.read("iot-rule-errors/b.json")).toBe('{"b":1}');
  });
});

describe("createStreamWriter", () => {
  it("gives each record's outcome in the order the records were sent", async () => {
    kinesis.on(PutRecordsCommand).resolves({
      Records: [
        { SequenceNumber: "seq-1", ShardId: "shard-1" },
        { ErrorCode: "ProvisionedThroughputExceededException", ErrorMessage: "slow down" },
      ],
      FailedRecordCount: 1,
    });

    const results = await createStreamWriter("stream", "openjii-dev").put([
      { data: '{"a":1}', partitionKey: "replay/run/0" },
      { data: '{"a":2}', partitionKey: "replay/run/1" },
    ]);

    expect(results).toEqual([
      { sequenceNumber: "seq-1", error: null },
      { sequenceNumber: null, error: "ProvisionedThroughputExceededException: slow down" },
    ]);
    const [call] = kinesis.commandCalls(PutRecordsCommand);
    expect(call.args[0].input.StreamName).toBe("stream");
    expect(call.args[0].input.Records?.map((record) => record.PartitionKey)).toEqual([
      "replay/run/0",
      "replay/run/1",
    ]);
  });

  it("lists every page of the shards within the stream's retention", async () => {
    const shard = (id: string) => ({
      ShardId: id,
      HashKeyRange: { StartingHashKey: "0", EndingHashKey: "1" },
      SequenceNumberRange: { StartingSequenceNumber: "0" },
    });
    kinesis
      .on(ListShardsCommand)
      .resolvesOnce({ Shards: [shard("shardId-000000000000")], NextToken: "page-2" })
      .resolvesOnce({ Shards: [shard("shardId-000000000001")] });

    const shards = await createStreamWriter("stream", "openjii-dev").shardsInRetention();

    expect(shards).toEqual(["shardId-000000000000", "shardId-000000000001"]);
    expect(kinesis.commandCalls(ListShardsCommand).map((call) => call.args[0].input)).toEqual([
      { StreamName: "stream", ShardFilter: { Type: "FROM_TRIM_HORIZON" } },
      { NextToken: "page-2" },
    ]);
  });
});

describe("streamWriterConfig", () => {
  it("never lets the SDK resend a request, and opens a connection per request", () => {
    const config = streamWriterConfig("openjii-dev");

    const handler = config.requestHandler;
    const agent = handler !== undefined && "httpsAgent" in handler ? handler.httpsAgent : undefined;

    expect(config.maxAttempts).toBe(1);
    expect(config.profile).toBe("openjii-dev");
    expect(agent instanceof Agent ? agent.options.keepAlive : undefined).toBe(false);
  });
});

describe("billReaderConfig", () => {
  it("asks us-east-1, the only region Cost Explorer answers from", () => {
    expect(billReaderConfig("openjii-mgmt")).toEqual({
      profile: "openjii-mgmt",
      region: "us-east-1",
    });
  });
});

describe("createBillReader", () => {
  it("reads every page of the accounts' charges and names the accounts it can", async () => {
    explorer
      .on(GetCostAndUsageCommand)
      .resolvesOnce({
        DimensionValueAttributes: [{ Value: "111", Attributes: { description: "Prod" } }],
        ResultsByTime: [
          {
            Estimated: false,
            Groups: [
              { Keys: ["111", "Usage"], Metrics: { UnblendedCost: { Amount: "2132.40" } } },
              { Keys: ["111", "Tax"], Metrics: { UnblendedCost: { Amount: "447.80" } } },
              { Keys: ["333", "Usage"], Metrics: { UnblendedCost: { Amount: "1531" } } },
            ],
          },
        ],
        NextPageToken: "page-2",
      })
      .resolvesOnce({
        DimensionValueAttributes: [{ Value: "333", Attributes: { description: "Lakehouse" } }],
        ResultsByTime: [
          { Groups: [{ Keys: ["222", "Usage"], Metrics: { UnblendedCost: { Amount: "8.5" } } }] },
        ],
      });

    const read = await createBillReader("payer").charges("2026-11-01", "2026-12-01");

    expect(read).toEqual({
      charges: [
        { accountId: "111", accountName: "Prod", recordType: "Usage", usd: 2132.4 },
        { accountId: "111", accountName: "Prod", recordType: "Tax", usd: 447.8 },
        { accountId: "333", accountName: "Lakehouse", recordType: "Usage", usd: 1531 },
        { accountId: "222", accountName: "222", recordType: "Usage", usd: 8.5 },
      ],
      isEstimated: false,
    });
    const [first, second] = explorer.commandCalls(GetCostAndUsageCommand);
    expect(first.args[0].input).toMatchObject({
      TimePeriod: { Start: "2026-11-01", End: "2026-12-01" },
      Granularity: "MONTHLY",
      Metrics: ["UnblendedCost"],
      GroupBy: [
        { Type: "DIMENSION", Key: "LINKED_ACCOUNT" },
        { Type: "DIMENSION", Key: "RECORD_TYPE" },
      ],
    });
    expect(second.args[0].input.NextPageToken).toBe("page-2");
  });

  it("passes on Cost Explorer's mark that a period can still change", async () => {
    explorer.on(GetCostAndUsageCommand).resolves({
      ResultsByTime: [
        {
          Estimated: true,
          Groups: [{ Keys: ["111", "Usage"], Metrics: { UnblendedCost: { Amount: "12" } } }],
        },
      ],
    });

    const read = await createBillReader("payer").charges("2026-12-01", "2026-12-08");

    expect(read.isEstimated).toBe(true);
  });

  it("reads an amount in exponent form", async () => {
    explorer.on(GetCostAndUsageCommand).resolves({
      ResultsByTime: [
        { Groups: [{ Keys: ["111", "Usage"], Metrics: { UnblendedCost: { Amount: "1.2E-8" } } }] },
      ],
    });

    const read = await createBillReader("payer").charges("2026-11-01", "2026-12-01");

    expect(read.charges[0].usd).toBe(1.2e-8);
  });

  it.each([
    ["a word", { UnblendedCost: { Amount: "n/a" } }],
    ["an empty amount", { UnblendedCost: { Amount: "" } }],
    ["a blank amount", { UnblendedCost: { Amount: "  " } }],
    ["no amount", { UnblendedCost: {} }],
    ["no metric", {}],
  ])(
    "refuses a group with %s, so an incomplete answer is not read as a bill",
    async (_, metrics) => {
      explorer.on(GetCostAndUsageCommand).resolves({
        ResultsByTime: [
          {
            Groups: [
              { Keys: ["111", "Usage"], Metrics: { UnblendedCost: { Amount: "12" } } },
              { Keys: ["222", "Usage"], Metrics: metrics },
            ],
          },
        ],
      });

      await expect(createBillReader("payer").charges("2026-11-01", "2026-12-01")).rejects.toThrow(
        "Cost Explorer gave no amount for account 222's Usage",
      );
    },
  );
});
