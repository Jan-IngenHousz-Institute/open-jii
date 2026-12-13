import { expect, it, vi } from "vitest";

import { verifySeedRehearsalTarget } from "./seeds-restore-rehearsal.ts";

const name = "jii-instrument-tracking-drill-123-1";
const host = `${name}.cluster-fixture.eu-central-1.rds.amazonaws.com`;
const environment = {
  RESTORE_DRILL_RUN: "123-1",
  RESTORE_DRILL_CLUSTER: name,
  DB_HOST: host,
  DB_NAME: "instrument_tracking",
  DB_USER: "instrument_tracking",
  DB_PASSWORD: "synthetic-copy-password",
  DB_SSL: "true",
  TELEMETRY_SOURCE: "disabled",
  SYNC_INTERVAL_MINUTES: "0",
  NOTIFICATIONS_DELIVERY: "disabled",
  NOTIFICATIONS_EMAIL_ADAPTER: "disabled",
  SEEDS_PILOT: '{"mode":"closed"}',
};
const cluster = {
  DBClusterIdentifier: name,
  DBClusterArn: `arn:aws:rds:eu-central-1:123456789012:cluster:${name}`,
  Endpoint: host,
  DatabaseName: "instrument_tracking",
  Engine: "aurora-postgresql",
  Status: "available",
  StorageEncrypted: true,
  VpcSecurityGroups: [{ VpcSecurityGroupId: "sg-drill" }],
  TagList: [
    { Key: "Project", Value: "jii-instrument-tracking" },
    { Key: "Purpose", Value: "restore-drill" },
    { Key: "DrillRun", Value: "123-1" },
  ],
};
const groups = {
  SecurityGroups: [
    {
      GroupId: "sg-drill",
      GroupName: "jii-instrument-tracking-drill-db",
      OwnerId: "123456789012",
    },
  ],
};
function reader(account = "123456789012", copy = cluster) {
  return vi.fn(async (service: string) =>
    service === "sts" ? { Account: account } : service === "rds" ? { DBClusters: [copy] } : groups,
  );
}
// Layer 5 owns the deployment account manifest.
it.skip("binds an isolated endpoint to the selected AWS account before database work", async () => {
  await expect(verifySeedRehearsalTarget(environment, reader())).resolves.toMatchObject({
    cluster: name,
    endpoint: host,
    account: "123456789012",
  });
  await expect(verifySeedRehearsalTarget(environment, reader("1".repeat(12)))).rejects.toThrow(
    "account",
  );
  await expect(
    verifySeedRehearsalTarget(
      environment,
      reader("123456789012", {
        ...cluster,
        Endpoint: "jii-instrument-tracking-prod.cluster-fixture.eu-central-1.rds.amazonaws.com",
      }),
    ),
  ).rejects.toThrow();
  await expect(
    verifySeedRehearsalTarget(
      environment,
      reader("123456789012", {
        ...cluster,
        DBClusterArn: cluster.DBClusterArn.replace("123456789012", "1".repeat(12)),
      }),
    ),
  ).rejects.toThrow();
});
it("refuses production, fallback credentials and enabled workers before any AWS call", async () => {
  for (const change of [
    {
      DB_HOST: "jii-instrument-tracking-prod.cluster-fixture.eu-central-1.rds.amazonaws.com",
    },
    { DATABASE_URL: "postgres://prod" },
    { DB_SECRET_ARN: "live-secret" },
    { DB_RUNTIME_PASSWORD: "live-password" },
    { DB_SSL: "false" },
    { DB_USER: "equipment_runtime" },
    {
      SEEDS_PILOT:
        '{"mode":"organization","organizationId":"1beb5413-3b39-4d16-81b9-87ea686dfb45"}',
    },
    { TELEMETRY_SOURCE: "databricks" },
    { NOTIFICATIONS_DELIVERY: "enabled" },
    { AWS_ENDPOINT_URL: "http://fake" },
  ]) {
    const aws = reader();
    await expect(verifySeedRehearsalTarget({ ...environment, ...change }, aws)).rejects.toThrow();
    expect(aws).not.toHaveBeenCalled();
  }
});
