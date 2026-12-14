"""Keep routine platform plans out of the production Lab handoff."""

import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace

from deploy import import_evidence
from runner import aws, require

STAGES = ("off", "prepare", "imported", "handoff", "live")
EXCLUDE = (
    "module.lab",
    "module.lab_subdomain_delegation",
    "data.aws_route53_records.lab_parent",
    "data.aws_ssm_parameter.lab_import",
    "data.aws_ssm_parameter.lab_release",
    "data.aws_ecs_service.lab_candidate",
)


def applied():
    name = "/lab/prod/deployment"
    response = aws("ssm", "get-parameters", Names=[name])
    if response["InvalidParameters"] == [name] and not response["Parameters"]:
        return {"stage": "off", "importVersion": 0, "rollback": False}
    (item,) = response["Parameters"]
    require(item["Name"] == name and item["Type"] == "String")
    return json.loads(item["Value"])


def transition(current, desired):
    stage, target = current["stage"], desired["lab_stage"]
    step = STAGES.index(target) - STAGES.index(stage)
    before, after = current["importVersion"], desired.get("lab_import_version", 0)
    rollback = desired.get("lab_rollback", False)
    if rollback:
        require(
            target in ("handoff", "imported") and step in (-1, 0) and before == after
        )
        return
    require(step in (0, 1))
    if target == "imported":
        require(after > before if current["rollback"] or step else after >= before)
    else:
        require(not current["rollback"] and after == before)


def recheck(desired):
    current = applied()
    transition(current, desired)
    target = desired["lab_stage"]
    if desired.get("lab_rollback") or target not in ("handoff", "live"):
        return
    if current["stage"] == target == "live":
        return
    account = aws("sts", "get-caller-identity")["Account"]
    marker = import_evidence(SimpleNamespace(path="/lab/prod", registry=account))
    require(
        marker["verified"] is True
        and marker["importVersion"] == desired["lab_import_version"]
    )


def plan_scope(dedicated):
    try:
        desired = json.loads(
            Path("infrastructure/env/prod/lab.auto.tfvars.json").read_text()
        )
        current = applied()
        if dedicated:
            transition(current, desired)
            return []
        if current["stage"] == desired["lab_stage"] == "off":
            return []
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
        if dedicated:
            raise
    print("::warning::Production Lab infrastructure is held for a dedicated release.")
    return [f"-exclude={address}" for address in EXCLUDE]


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["recheck"]:
            recheck(
                json.loads(
                    Path("infrastructure/env/prod/lab.auto.tfvars.json").read_text()
                )
            )
            sys.exit(0)
        options = plan_scope(os.environ["LAB_CHANGE"] == "true")
        if options:
            with open(os.environ["GITHUB_ENV"], "a") as out:
                print("TF_CLI_ARGS_plan=" + " ".join(options), file=out)
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
        sys.exit(
            "Lab stage change refused. Check the applied stage, import version and recorded rollback."
        )
