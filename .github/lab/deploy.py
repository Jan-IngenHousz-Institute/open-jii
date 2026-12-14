"""Deploy only digest-pinned images built by this release."""

import http.client
import json
import os
import re
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from runner import aws, main, parameter, require, save


def import_evidence(lab):
    name = f"{lab.path}/import"
    account = lab.registry.split(".")[0]
    role = os.environ.get("LAB_IMPORT_WRITER_ROLE_ARN", "")
    require(re.fullmatch(r"[0-9]{12}", account))
    require(re.fullmatch(rf"arn:aws:iam::{account}:role/[\w+=,.@/-]+", role))
    leaf = role.rsplit("/", 1)[-1]
    require(leaf and not leaf.startswith("GithubActions"))

    item = aws("ssm", "get-parameter", Name=name, WithDecryption=True)["Parameter"]
    (metadata,) = aws(
        "ssm",
        "describe-parameters",
        ParameterFilters=[{"Key": "Name", "Option": "Equals", "Values": [name]}],
    )["Parameters"]
    require(
        item["Name"] == metadata["Name"] == name
        and item["Type"] == metadata["Type"] == "SecureString"
        and item["Version"] == metadata["Version"]
        and item["LastModifiedDate"] == metadata["LastModifiedDate"]
    )
    writer = metadata["LastModifiedUser"]
    # SSO sessions identify the role by its account and unique name, without its IAM path.
    prefix = f"arn:aws:sts::{account}:assumed-role/{leaf}/"
    require(
        writer == role
        or (
            writer.startswith(prefix)
            and re.fullmatch(r"[\w+=,.@-]+", writer[len(prefix) :])
        )
    )
    evidence = json.loads(item["Value"])
    expires = evidence.get("expires", "")
    require(
        isinstance(expires, str)
        and re.fullmatch(
            r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})",
            expires,
        )
    )
    require(
        datetime.fromisoformat(expires.replace("Z", "+00:00"))
        > datetime.now(timezone.utc)
    )
    return {**evidence, "importVersion": item["Version"]}


def image_version(image, sha):
    subprocess.run(
        ["docker", "pull", "--quiet", image], check=True, capture_output=True
    )
    labels = json.loads(
        subprocess.check_output(
            [
                "docker",
                "image",
                "inspect",
                "--format",
                "{{json .Config.Labels}}",
                image,
            ],
            stderr=subprocess.PIPE,
        )
    )
    version = labels["org.opencontainers.image.version"]
    require(labels["org.opencontainers.image.revision"] == sha)
    require(
        version == f"commit-{sha[:12]}" or re.fullmatch(r"lab-v\d+\.\d+\.\d+", version)
    )
    return version


def verify(url, version, sha):
    for path in ("/api/health", "/login"):
        conn = http.client.HTTPSConnection(urlsplit(url).hostname, timeout=100)
        try:
            conn.request("GET", path)
            response = conn.getresponse()
            require(response.status == 200)
            if path == "/api/health":
                data = json.loads(response.read(8192))
                require(data["ok"] is True and data["db"] is True)
                require(data["version"] == version and data["revision"] == sha)
        finally:
            conn.close()


def update(lab, arn, count):
    aws(
        "ecs",
        "update-service",
        cluster=lab.cluster,
        service=lab.config["service"],
        taskDefinition=arn,
        desiredCount=count,
    )
    for _ in range(90):
        time.sleep(10)
        state = lab.service()
        if len(state["deployments"]) == 1 and state["runningCount"] == count:
            deployment = state["deployments"][0]
            if deployment["rolloutState"] == "COMPLETED":
                require(
                    state["taskDefinition"] == arn
                    and deployment["taskDefinition"] == arn
                )
                return
    raise TimeoutError()


def deploy(lab):
    sha = os.environ["RELEASE_SHA"]
    image = lab.image(sha)
    version = image_version(image, sha)
    old = lab.service()
    require(len(old["deployments"]) == 1)
    binding = {}
    if lab.target == "prod" and lab.stage == "imported":
        evidence = import_evidence(lab)
        require(
            evidence["verified"] is True
            and evidence["importVersion"] == lab.config["importVersion"]
            and evidence["image"] == image
            and evidence["sha"] == sha
        )
        binding = {"importVersion": evidence["importVersion"]}
    elif lab.target == "prod" and lab.stage == "live":
        previous = parameter(f"{lab.path}/released")
        require(previous["web"] == old["taskDefinition"])
        if previous["stage"] == "imported":
            evidence = import_evidence(lab)
            require(
                evidence["verified"] is True
                and evidence["importVersion"] == lab.config["importVersion"]
            )
            require(
                all(
                    previous[key] == evidence[key]
                    for key in ("image", "sha", "importVersion")
                )
            )
        else:
            require(previous["stage"] == "live")
    if lab.stage == "prepare":
        require(old["desiredCount"] == 0)

    platform = lab.image(sha, platform=True)
    provision = lab.render("provision", platform)
    lab.run(provision, "provision")
    lab.run(lab.render("migrate", image), "migrate")
    if old["desiredCount"] == 0:
        # Migration 0006 creates the runtime role. Cap it before the first start.
        lab.run(provision, "provision")
    if lab.stage == "prepare":
        print("Schema ready. Service remains stopped.")
        return
    lab.run(lab.render("bootstrap", image), "bootstrap")
    web = lab.render("web", image)
    privacy = lab.render("privacy", image)
    if lab.config["telemetry"]:
        for days in (90, 2):
            lab.run(web, "lab", ["node", "scripts/sync.mjs", f"--window-days={days}"])
    if not lab.config["active"]:
        # Public DNS still points at the source. Probe the candidate in its own task.
        probe = Path(".github/lab/probe.cjs").read_text()
        lab.run(web, "lab", ["node", "-e", probe, version, sha])

    if binding:
        require(import_evidence(lab) == evidence)
    print("Updating Lab service", flush=True)
    try:
        update(lab, web, max(1, old["desiredCount"]))
        if lab.config["active"]:
            verify(lab.url, version, sha)
        if binding:
            require(import_evidence(lab) == evidence)
        save(
            f"{lab.path}/released",
            {
                "web": web,
                "privacy": privacy,
                "stage": lab.stage,
                "sha": sha,
                "image": image,
                "version": version,
                **binding,
            },
            overwrite=True,
        )
    except Exception:
        print(
            "Restoring previous service revision and count. Database changes remain.",
            flush=True,
        )
        update(lab, old["taskDefinition"], old["desiredCount"])
        raise
    print("Lab release verified")


if __name__ == "__main__":
    main(deploy)
