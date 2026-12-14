import { expect, it, vi } from "vitest";

import { verifySeedRehearsalTarget } from "./seeds-restore-rehearsal.ts";

const name = "jii-instrument-tracking-drill-123-1";
const host = `${name}.cluster-fixture.eu-central-1.rds.amazonaws.com`;
const environment = {
  RESTORE_DRILL_ACCOUNT_ID: "123456789012",
  RESTORE_DRILL_ENVIRONMENT: "prod",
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
  VpcSecurityGroups: [{ VpcSecurityGroupId: "sg-abc" }],
  TagList: [
    { Key: "LabDrill", Value: "123-1" },
    { Key: "Project", Value: "open-jii" },
    { Key: "Purpose", Value: "lab-restore" },
  ],
};
const groups = {
  SecurityGroups: [
    {
      GroupId: "sg-abc",
      GroupName: `${name}-db`,
      Tags: cluster.TagList,
      OwnerId: "123456789012",
    },
  ],
};
const record = { accountId: environment.RESTORE_DRILL_ACCOUNT_ID, databaseSecurityGroup: "sg-abc" };
function reader(
  account = environment.RESTORE_DRILL_ACCOUNT_ID,
  copy = cluster,
  group = groups.SecurityGroups[0],
  approval = record,
  live = "sg-def",
) {
  return vi.fn(async (service: string, _operation: string, args: readonly string[]) => {
    if (service === "ssm") {
      const request = args[1] === "/lab/prod/drill/123-1/request";
      return {
        Parameter: {
          Name: args[1],
          Type: request ? "SecureString" : "String",
          Value: JSON.stringify(request ? approval : { db_sg: live }),
        },
      };
    }
    if (service === "sts") return { Account: account };
    if (service === "rds") return { DBClusters: [copy] };
    return { SecurityGroups: [group] };
  });
}
it("refuses an unapproved account even if the environment, session and resources agree", async () => {
  await expect(
    verifySeedRehearsalTarget(
      environment,
      reader(undefined, cluster, undefined, { ...record, accountId: "1".repeat(12) }),
    ),
  ).rejects.toThrow();
});
it("refuses the platform network and any group absent from the approval", async () => {
  for (const aws of [
    reader(undefined, cluster, undefined, record, "sg-abc"),
    reader(undefined, cluster, undefined, { ...record, databaseSecurityGroup: "sg-aaa" }),
  ])
    await expect(verifySeedRehearsalTarget(environment, aws)).rejects.toThrow("unapproved");
});
it.each(["Project", "Purpose", "LabDrill"])(
  "requires the %s tag on the cluster and group",
  async (key) => {
    const wrong = cluster.TagList.map((tag) =>
      tag.Key === key ? { Key: key, Value: "wrong" } : tag,
    );
    await expect(
      verifySeedRehearsalTarget(environment, reader(undefined, { ...cluster, TagList: wrong })),
    ).rejects.toThrow();
    await expect(
      verifySeedRehearsalTarget(
        environment,
        reader(undefined, cluster, { ...groups.SecurityGroups[0], Tags: wrong }),
      ),
    ).rejects.toThrow();
  },
);
it.each([{ OwnerId: "1".repeat(12) }, { GroupName: "other" }, { GroupId: "sg-def" }])(
  "rejects group changes %o",
  async (change) => {
    await expect(
      verifySeedRehearsalTarget(
        environment,
        reader(undefined, cluster, { ...groups.SecurityGroups[0], ...change }),
      ),
    ).rejects.toThrow();
  },
);
it.each([
  { StorageEncrypted: false },
  { VpcSecurityGroups: [] },
  { VpcSecurityGroups: [...cluster.VpcSecurityGroups, ...cluster.VpcSecurityGroups] },
])("rejects cluster changes %o", async (change) => {
  await expect(
    verifySeedRehearsalTarget(environment, reader(undefined, { ...cluster, ...change })),
  ).rejects.toThrow();
});
it("binds an isolated endpoint to the selected AWS account before database work", async () => {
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
    { RESTORE_DRILL_ACCOUNT_ID: "" },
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
