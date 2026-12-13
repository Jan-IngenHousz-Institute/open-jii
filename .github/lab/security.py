"""Check the running digest and the Lab alarm without opening a DB connection."""

import os

from runner import aws, main, require


def security(lab):
    release = lab.current()
    arns = aws(
        "ecs", "list-tasks", cluster=lab.cluster, serviceName=lab.config["service"]
    )["taskArns"]
    require(arns and len(arns) <= 100)
    tasks = aws("ecs", "describe-tasks", cluster=lab.cluster, tasks=arns)
    require(not tasks.get("failures") and len(tasks["tasks"]) == len(arns))
    digest = release["image"].split("@")[1]
    for task in tasks["tasks"]:
        (container,) = task["containers"]
        require(
            task["taskDefinitionArn"] == release["web"]
            and container["imageDigest"] == digest
        )
    alarms = aws("cloudwatch", "describe-alarms", AlarmNames=[f"{lab.repo}-unhealthy"])
    (alarm,) = alarms["MetricAlarms"]
    require(alarm["StateValue"] == "OK")
    scan = aws(
        "ecr",
        "describe-image-scan-findings",
        repositoryName=lab.repo,
        imageId={"imageDigest": digest},
    )
    require(scan["imageScanStatus"]["status"] in ("COMPLETE", "ACTIVE"))
    counts = scan["imageScanFindings"]["findingSeverityCounts"]
    require(counts.get("CRITICAL", 0) == 0 and counts.get("HIGH", 0) == 0)
    with open(os.environ["GITHUB_OUTPUT"], "a") as out:
        print(f"image={release['image']}", file=out)
    print("Running digest, ECR findings and target alarm checked.")


if __name__ == "__main__":
    main(security)
