"""Accept a privately restored Lab copy. Never attach a live role or service."""

import os
import re
import time

from runner import aws, main, parameter, register, require, save, task_definition


def isolated_cluster(run, instance, cluster, live_sg):
    name = f"jii-instrument-tracking-drill-{run}"
    require(re.fullmatch(r"[0-9]+-[0-9]+", run))
    require(instance["DBInstanceIdentifier"] == name == instance["DBClusterIdentifier"])
    require(
        cluster["DBClusterIdentifier"] == name
        and cluster["Engine"] == "aurora-postgresql"
    )
    require(
        not instance["PubliclyAccessible"]
        and instance["DBInstanceStatus"] == "available"
    )
    require(cluster["StorageEncrypted"] and cluster["Status"] == "available")
    require(
        all(g["VpcSecurityGroupId"] != live_sg for g in cluster["VpcSecurityGroups"])
    )
    for resource in (instance, cluster):
        tags = {pair["Key"]: pair["Value"] for pair in resource["TagList"]}
        require(tags.get("LabDrill") == run)
    host = instance["Endpoint"]["Address"]
    require(
        host.startswith(name + ".") and host.endswith(".eu-central-1.rds.amazonaws.com")
    )
    return host


def restore(lab):
    run = os.environ["DRILL"]
    require(re.fullmatch(r"[0-9]+-[0-9]+", run))
    name = f"jii-instrument-tracking-drill-{run}"
    base = f"{lab.path}/drill/{run}"
    request = parameter(f"{base}/request", private=True)
    release = lab.current()
    (instance,) = aws("rds", "describe-db-instances", DBInstanceIdentifier=name)[
        "DBInstances"
    ]
    (cluster,) = aws("rds", "describe-db-clusters", DBClusterIdentifier=name)[
        "DBClusters"
    ]
    host = isolated_cluster(run, instance, cluster, lab.config["db_sg"])
    group = request["taskSecurityGroup"]
    require(
        group not in (lab.config["sg"], lab.config["runner_sg"], lab.config["db_sg"])
    )
    (security,) = aws("ec2", "describe-security-groups", GroupIds=[group])[
        "SecurityGroups"
    ]
    require(
        not security["IpPermissions"]
        and {"Key": "LabDrill", "Value": run} in security["Tags"]
    )
    role = request["executionRole"]
    account = lab.registry.split(".")[0]
    require(role.startswith(f"arn:aws:iam::{account}:role/"))
    reviewed = aws("iam", "get-role", RoleName=role.split("/")[-1])["Role"]
    require(
        reviewed["Arn"] == role
        and {"Key": "LabDrill", "Value": run} in reviewed["Tags"]
    )
    secret = aws(
        "secretsmanager",
        "describe-secret",
        SecretId=f"jii/instrument-tracking/{lab.target}/drill/{run}",
    )
    require({"Key": "LabDrill", "Value": run} in secret["Tags"])

    (web,) = task_definition(release["web"])["containerDefinitions"]
    identity = {
        "LAB_ENVIRONMENT",
        "BETTER_AUTH_URL",
        "OPENJII_SESSION_COOKIE",
        "OPENJII_ADMIN_ORG_ID",
        "OPENJII_LOGIN_URL",
        "OPENJII_AUTH_URL",
        "AUTH_PROVIDERS",
    }
    env = {
        item["name"]: item["value"]
        for item in web["environment"]
        if item["name"] in identity
    }
    require(set(env) == identity and env["LAB_ENVIRONMENT"] == lab.target)
    env.update(
        DB_HOST=host,
        DB_NAME="instrument_tracking",
        DB_USER="instrument_tracking",
        DB_SSL="true",
        RESTORE_DRILL_RUN=run,
        RESTORE_DRILL_CLUSTER=name,
        HOST="127.0.0.1",
        TELEMETRY_SOURCE="disabled",
        SYNC_INTERVAL_MINUTES="0",
        NOTIFICATIONS_DELIVERY="disabled",
        NOTIFICATIONS_EMAIL_ADAPTER="disabled",
    )
    # Local-only login rendering. The drill cannot use a real OAuth client or session.
    bootstrap = """
      process.env.BETTER_AUTH_SECRET = require('node:crypto').randomBytes(32).toString('hex');
      if (process.env.AUTH_PROVIDERS.includes('github')) {
        process.env.AUTH_GITHUB_CLIENT_ID = 'drill';
        process.env.AUTH_GITHUB_CLIENT_SECRET = 'drill';
      }
      import('./scripts/restore-acceptance.mjs').then(m => m.acceptRestore()).catch(() => process.exit(1));
    """
    definition = register(
        {
            "family": name,
            "requiresCompatibilities": ["FARGATE"],
            "networkMode": "awsvpc",
            "cpu": "512",
            "memory": "1024",
            "executionRoleArn": role,
            "containerDefinitions": [
                {
                    "name": "drill",
                    "image": release["image"],
                    "command": ["node", "-e", bootstrap],
                    "environment": [{"name": k, "value": v} for k, v in env.items()],
                    "secrets": [{"name": "DB_PASSWORD", "valueFrom": secret["ARN"]}],
                }
            ],
        }
    )
    try:
        lab.run(definition, "drill", security_group=group)
        save(
            f"{lab.path}/results/drill/{run}/accepted",
            {"release": release, "completed": int(time.time())},
            private=True,
        )
    finally:
        aws("ecs", "deregister-task-definition", taskDefinition=definition)
    print(
        "Isolated Lab restore accepted. Retain private evidence and finish drill cleanup."
    )


if __name__ == "__main__":
    main(restore)
