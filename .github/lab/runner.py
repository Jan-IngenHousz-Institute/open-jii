"""Shared release and operations client. Never relay raw task payloads to public logs."""

import json
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path


def require(condition):
    if not condition:
        raise ValueError("Lab contract mismatch")


def aws(service, command, **payload):
    result = subprocess.run(
        [
            "aws",
            service,
            command,
            "--cli-input-json",
            "file:///dev/stdin",
            "--output",
            "json",
        ],
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        timeout=60,
        check=True,
    )
    return json.loads(result.stdout or "{}")


def parameter(name, private=False):
    item = aws("ssm", "get-parameter", Name=name, WithDecryption=private)["Parameter"]
    require(item["Type"] == ("SecureString" if private else "String"))
    return json.loads(item["Value"])


def save(name, value, private=False, overwrite=False):
    aws(
        "ssm",
        "put-parameter",
        Name=name,
        Value=json.dumps(value),
        Overwrite=overwrite,
        Type="SecureString" if private else "String",
    )


def task_definition(arn):
    return aws("ecs", "describe-task-definition", taskDefinition=arn)["taskDefinition"]


def register(definition):
    allowed = (
        "family",
        "networkMode",
        "taskRoleArn",
        "executionRoleArn",
        "containerDefinitions",
        "requiresCompatibilities",
        "cpu",
        "memory",
        "runtimePlatform",
        "ephemeralStorage",
    )
    return aws(
        "ecs",
        "register-task-definition",
        **{k: definition[k] for k in allowed if k in definition},
    )["taskDefinition"]["taskDefinitionArn"]


class Lab:
    def __init__(self):
        self.target = os.environ["LAB_TARGET"]
        require(
            self.target in ("dev", "prod")
            and os.environ["AWS_REGION"] == "eu-central-1"
        )
        settings = json.loads(
            Path(f"infrastructure/env/{self.target}/lab.auto.tfvars.json").read_text()
        )
        self.stage = settings["lab_stage"]
        require(self.stage in ("prepare", "imported", "live"))
        self.path = f"/lab/{self.target}"
        self.config = c = parameter(f"{self.path}/deployment")
        require(c["stage"] == self.stage and not c["rollback"])
        require(c["importVersion"] == settings.get("lab_import_version", 0))
        account = aws("sts", "get-caller-identity")["Account"]
        self.registry = f"{account}.dkr.ecr.eu-central-1.amazonaws.com"
        self.repo = f"jii-instrument-tracking-{self.target}"
        self.cluster = f"lab-cluster-{self.target}"
        self.url = (
            "https://lab.dev.openjii.org"
            if self.target == "dev"
            else "https://lab.openjii.org"
        )
        require(
            c["repository"] == self.repo
            and c["url"] == self.url
            and c["cluster"] == self.cluster
        )
        require(
            c["service"] == f"lab-{self.target}"
            and c["runner"] == f"db-migration-runner-cluster-{self.target}"
        )
        require(c["active"] == (self.target == "dev" or self.stage == "live"))
        require(c["imported"] == (self.target == "dev" or self.stage != "prepare"))
        require(not c["telemetry"] or (self.target == "prod" and self.stage == "live"))
        require(
            c["subnets"]
            and all(re.fullmatch("subnet-[0-9a-f]+", s) for s in c["subnets"])
        )
        require(all(re.fullmatch("sg-[0-9a-f]+", c[k]) for k in ("sg", "runner_sg")))
        for key in ("provision", "migrate", "bootstrap", "web", "privacy"):
            family = {
                "provision": f"db-migration-runner-lab-{self.target}",
                "web": c["service"],
            }.get(key, f"{self.repo}-{key}")
            require(
                re.fullmatch(
                    f"arn:aws:ecs:eu-central-1:{account}:task-definition/{family}:[0-9]+",
                    c["tasks"][key],
                )
            )

    def image(self, sha, platform=False):
        require(re.fullmatch("[0-9a-f]{40}", sha))
        repo = "db-migration-runner-ecr" if platform else self.repo
        response = aws(
            "ecr", "batch-get-image", repositoryName=repo, imageIds=[{"imageTag": sha}]
        )
        require(not response.get("failures"))
        (image,) = response["images"]
        digest = image["imageId"]["imageDigest"]
        require(re.fullmatch("sha256:[0-9a-f]{64}", digest))
        return f"{self.registry}/{repo}@{digest}"

    def service(self):
        response = aws(
            "ecs",
            "describe-services",
            cluster=self.cluster,
            services=[self.config["service"]],
        )
        require(not response.get("failures"))
        (service,) = response["services"]
        return service

    def current(self):
        release = parameter(f"{self.path}/released")
        service = self.service()
        require(
            service["taskDefinition"] == release["web"] and service["runningCount"] > 0
        )
        require(
            len(service["deployments"]) == 1
            and service["deployments"][0]["rolloutState"] == "COMPLETED"
        )
        require(self.image(release["sha"]) == release["image"])
        require(
            task_definition(release["web"])["containerDefinitions"][0]["image"]
            == release["image"]
        )
        return release

    def render(self, key, image):
        definition = task_definition(self.config["tasks"][key])
        (container,) = definition["containerDefinitions"]
        base = "db-migration-runner-ecr" if key == "provision" else self.repo
        require(
            container["image"] == f"{self.registry}/{base}"
            and image.startswith(container["image"] + "@sha256:")
        )
        require(container["name"] == ("lab" if key == "web" else key))
        if key == "provision":
            require(
                container["entryPoint"][:5]
                == ["/sbin/tini", "--", "node", "--input-type=commonjs", "-e"]
            )
            require(
                container["entryPoint"][5]
                == Path("infrastructure/modules/lab/provision.cjs").read_text()
            )
        elif key != "web":
            require(
                container["entryPoint"]
                == ["/sbin/tini", "--", "node", f"scripts/{key}.mjs"]
            )
        container["image"] = image
        return register(definition)

    def run(self, arn, name, args=None, security_group=None):
        platform = name == "provision"
        cluster = self.config["runner"] if platform else self.cluster
        group = security_group or self.config["runner_sg" if platform else "sg"]
        network = {
            "subnets": self.config["subnets"],
            "securityGroups": [group],
            "assignPublicIp": "DISABLED",
        }
        owner = f"lab-{os.environ['GITHUB_RUN_ID']}-{os.environ['GITHUB_RUN_ATTEMPT']}"
        overrides = (
            {"containerOverrides": [{"name": name, "command": args}]} if args else {}
        )
        print(f"Starting {name}", flush=True)
        result = aws(
            "ecs",
            "run-task",
            cluster=cluster,
            taskDefinition=arn,
            launchType="FARGATE",
            startedBy=owner,
            networkConfiguration={"awsvpcConfiguration": network},
            overrides=overrides,
        )
        require(not result.get("failures"))
        (task,) = result["tasks"]
        task_arn = task["taskArn"]
        try:
            for _ in range(180):
                time.sleep(5)
                response = aws(
                    "ecs", "describe-tasks", cluster=cluster, tasks=[task_arn]
                )
                require(not response.get("failures"))
                (task,) = response["tasks"]
                require(
                    task["startedBy"] == owner
                    and task["taskDefinitionArn"] == arn
                    and task["taskArn"] == task_arn
                )
                if task["lastStatus"] == "STOPPED":
                    (container,) = task["containers"]
                    require(container["name"] == name and container["exitCode"] == 0)
                    return task_arn.split("/")[-1]
            raise TimeoutError()
        finally:
            if (
                task.get("startedBy") == owner
                and task.get("taskDefinitionArn") == arn
                and task.get("lastStatus") != "STOPPED"
            ):
                aws("ecs", "stop-task", cluster=cluster, task=task_arn)


def main(action):
    def interrupted(*_):
        raise InterruptedError()

    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    try:
        action(Lab())
    except Exception as error:  # noqa: BLE001 - never emit private provider payloads.
        print(
            f"Lab job failed ({type(error).__name__}). Check restricted task and deployment records.",
            file=sys.stderr,
        )
        sys.exit(1)
