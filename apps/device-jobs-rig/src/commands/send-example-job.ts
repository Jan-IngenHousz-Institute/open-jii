import { CreateJobCommand, IoTClient } from "@aws-sdk/client-iot";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { z } from "zod";

import { buildExampleImage } from "../virtual-ambyte/example-image.ts";

const BUCKET = "open-jii-firmware-local";
const THING_ARN = "arn:aws:iot:local:000000000000:thing";
const PRESIGN_ROLE = "arn:aws:iam::000000000000:role/open_jii_local_iot_jobs_presign";

const { values } = parseArgs({
  options: {
    endpoint: { type: "string", default: "http://127.0.0.1:8930" },
    version: { type: "string", default: "v1.3.0" },
    family: { type: "string", default: "ambyte" },
    count: { type: "string", default: "3" },
    prefix: { type: "string", default: "virtual-ambyte" },
  },
});
const count = z.coerce.number().int().min(1).max(100).parse(values.count);

const client = {
  endpoint: values.endpoint,
  region: "local",
  credentials: { accessKeyId: "local", secretAccessKey: "local" },
};
const image = buildExampleImage(values.version.replace(/^v/, ""));
const sha256 = createHash("sha256").update(image).digest("hex");
const key = `${values.family}/${values.version}/${sha256}/firmware.bin`;

await new S3Client(client).send(
  new PutObjectCommand({ Bucket: BUCKET, Key: key, Body: image, ChecksumAlgorithm: "SHA256" }),
);

const { jobId } = await new IoTClient(client).send(
  new CreateJobCommand({
    jobId: `fw-${values.family}-${values.version.replace(/[^a-zA-Z0-9_-]/g, "-")}-${Date.now()}`,
    targets: Array.from(
      { length: count },
      (_, index) => `${THING_ARN}/${values.prefix}-${String(index + 1).padStart(3, "0")}`,
    ),
    document: JSON.stringify({
      operation: "firmware-update",
      family: values.family,
      version: values.version,
      sha256,
      url: `\${aws:iot:s3-presigned-url:https://s3.eu-central-1.amazonaws.com/${BUCKET}/${key}}`,
    }),
    presignedUrlConfig: { roleArn: PRESIGN_ROLE, expiresInSec: 3600 },
    targetSelection: "SNAPSHOT",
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
  }),
);

console.log(`Created job ${jobId ?? ""} for ${count} virtual Ambytes. Watch the rig's terminal.`);
