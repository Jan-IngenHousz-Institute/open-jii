import {
  CancelJobCommand,
  CancelJobExecutionCommand,
  CreateJobCommand,
  DescribeJobCommand,
  DescribeJobExecutionCommand,
  GetJobDocumentCommand,
  IoTClient,
  ListJobExecutionsForJobCommand,
} from "@aws-sdk/client-iot";
import type { CreateJobCommandInput, JobExecutionStatus } from "@aws-sdk/client-iot";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, vi } from "vitest";

import type { JobPace } from "../src/rig/job.ts";
import { Rig } from "../src/rig/rig.ts";
import { VirtualFleet } from "../src/virtual-ambyte/virtual-fleet.ts";
import type { FleetSettings } from "../src/virtual-ambyte/virtual-fleet.ts";

export const BUCKET = "open-jii-firmware-test";
const ACCOUNT = "arn:aws:iot:eu-central-1:000000000000";

export const arnOf = (thingName: string) => `${ACCOUNT}:thing/${thingName}`;

/** A rig on free ports, with the real SDK clients pointed at it. */
export class RigBench {
  readonly iot: IoTClient;
  readonly s3: S3Client;
  private readonly fleets: VirtualFleet[] = [];
  private readonly activities = new Map<string, string[]>();

  private constructor(
    readonly rig: Rig,
    private readonly directory: string,
  ) {
    const client = {
      endpoint: rig.httpUrl,
      region: "eu-central-1",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    };
    this.iot = new IoTClient(client);
    this.s3 = new S3Client(client);
  }

  static async start(pace: Partial<JobPace> = {}): Promise<RigBench> {
    const directory = await mkdtemp(join(tmpdir(), "device-jobs-rig-"));
    const rig = await Rig.start({
      httpPort: 0,
      mqttPort: 0,
      downloadPort: 0,
      minuteMs: 60_000,
      offerDelayMs: 20,
      cancelDelayMs: 50,
      ...pace,
      certificateDirectory: join(directory, "certificates"),
    });

    return new RigBench(rig, directory);
  }

  async stop(): Promise<void> {
    await Promise.all(this.fleets.map((fleet) => fleet.stop()));
    await this.rig.stop();
    this.iot.destroy();
    this.s3.destroy();
    await rm(this.directory, { recursive: true });
  }

  /** Makes AWS IoT know things that no unit answers for. */
  addThings(...thingNames: string[]): void {
    for (const thingName of thingNames) {
      this.rig.things.add(thingName);
    }
  }

  /** Answers once every unit that connects has heard whether it may use its job topics. */
  async startFleet(settings: Partial<FleetSettings> & Pick<FleetSettings, "members">) {
    const fleet = await VirtualFleet.create(this.rig, {
      runningVersion: "1.2.0",
      waits: { retryMs: 100, rebootMs: 20, healthGateMs: 300 },
      ...settings,
    });
    this.fleets.push(fleet);

    for (const unit of fleet.units) {
      const activity: string[] = [];
      this.activities.set(unit.thingName, activity);
      unit.on("activity", (line) => activity.push(line));
    }
    fleet.start();
    await vi.waitFor(() => {
      for (const { thingName } of fleet.units) {
        expect(this.activityOf(thingName)).toContainEqual(
          expect.stringMatching(/^(online|stays offline)/),
        );
      }
    }, 10_000);

    return fleet;
  }

  /** Everything the unit said since it started. */
  activityOf(thingName: string): string[] {
    return this.activities.get(thingName) ?? [];
  }

  /** Stores the image and answers the document the firmware rollout workflow writes for it. */
  async publish(image: Buffer, version: string) {
    const sha256 = createHash("sha256").update(image).digest("hex");
    const key = `ambyte/${version}/${sha256}/firmware.bin`;
    await this.s3.send(new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: image }));

    return {
      operation: "firmware-update",
      family: "ambyte",
      version,
      sha256,
      url: `\${aws:iot:s3-presigned-url:https://s3.eu-central-1.amazonaws.com/${BUCKET}/${key}}`,
    };
  }

  createJob(
    jobId: string,
    thingNames: string[],
    document: object = {},
    settings: Partial<CreateJobCommandInput> = {},
  ) {
    return this.iot.send(
      new CreateJobCommand({
        jobId,
        targets: thingNames.map(arnOf),
        document: JSON.stringify(document),
        targetSelection: "SNAPSHOT",
        presignedUrlConfig: {
          roleArn: "arn:aws:iam::000000000000:role/presign",
          expiresInSec: 3600,
        },
        ...settings,
      }),
    );
  }

  async describeJob(jobId: string) {
    const { job } = await this.iot.send(new DescribeJobCommand({ jobId }));
    return job;
  }

  async getDocument(jobId: string) {
    const { document } = await this.iot.send(new GetJobDocumentCommand({ jobId }));
    return document;
  }

  async describeExecution(jobId: string, thingName: string) {
    const { execution } = await this.iot.send(
      new DescribeJobExecutionCommand({ jobId, thingName }),
    );
    return execution;
  }

  async listExecutions(
    jobId: string,
    page: { status?: JobExecutionStatus; maxResults?: number; nextToken?: string } = {},
  ) {
    return this.iot.send(new ListJobExecutionsForJobCommand({ jobId, ...page }));
  }

  cancelJob(jobId: string, force?: boolean) {
    return this.iot.send(
      new CancelJobCommand({ jobId, force, reasonCode: "USER_INITIATED", comment: "Stopped" }),
    );
  }

  cancelExecution(jobId: string, thingName: string, force?: boolean) {
    return this.iot.send(new CancelJobExecutionCommand({ jobId, thingName, force }));
  }

  /** The unit's status, reason and version once its execution reaches the status. */
  async outcome(jobId: string, thingName: string, status: JobExecutionStatus) {
    return vi.waitFor(
      async () => {
        const execution = await this.describeExecution(jobId, thingName);
        if (execution?.status !== status) {
          throw new Error(`${thingName} is ${execution?.status}, not ${status}`);
        }
        return execution.statusDetails?.detailsMap;
      },
      { timeout: 10_000, interval: 20 },
    );
  }
}
