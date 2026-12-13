"""Fixed Lab privacy operations. Only aggregate status may leave the job."""

import json
import os
import re
import time

from runner import aws, main, parameter, require, save, task_definition

COUNT_FIELDS = {
    "people",
    "requests",
    "proposals",
    "proposalMessages",
    "allocations",
    "events",
}
# Older reviewed immutable images omit seedActors or seedTextRows. Additions
# remain optional for those images, but are strictly bounded integers if sent.
OPTIONAL_COUNT_FIELDS = {"relatedAssets", "seedActors", "seedTextRows"}
RETENTION_COUNT_FIELDS = (
    COUNT_FIELDS
    | OPTIONAL_COUNT_FIELDS
    | {"decisions", "accountErasures", "personRedactions", "retained", "alreadyApplied"}
)
# Match the CLI's canonical lowercase z.uuid(), including RFC nil/max values.
UUID = r"(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)"
OBJECT_VERSION = r"[A-Za-z0-9._~+/=-]{1,1024}"
MANIFEST_DIGEST = r"[0-9a-f]{64}"


def binding_keys(selected):
    operation = selected.get("operation", "erase")
    return [
        "operation",
        {"erase": "caseId", "retention": "decisionSetId", "replay": "manifestId"}[
            operation
        ],
    ] + (
        []
        if operation == "erase"
        else ["schemaVersion", "objectVersion", "manifestDigest"]
    )


def command_arguments(selected):
    operation = selected.get("operation", "erase")
    if operation == "replay" or (operation == "retention" and selected["execute"]):
        validate_binding(selected)
    if operation == "erase":
        command = [operation, selected["caseId"], selected["operatorId"]]
    elif operation == "retention":
        command = [operation, selected["decisionSetId"], selected["operatorId"]]
        if selected["execute"]:
            command += [
                str(selected["schemaVersion"]),
                selected["objectVersion"],
                selected["manifestDigest"],
            ]
    else:
        command = [
            operation,
            selected["manifestId"],
            selected["objectVersion"],
            selected["manifestDigest"],
            selected["operatorId"],
        ]
    return command + (["--execute"] if selected["execute"] else [])


def validate_counts(counts, operation):
    required = COUNT_FIELDS if operation == "erase" else RETENTION_COUNT_FIELDS
    allowed = COUNT_FIELDS | OPTIONAL_COUNT_FIELDS if operation == "erase" else required
    maximum = 10000000 if operation == "erase" else 1000000
    require(
        isinstance(counts, dict)
        and required.issubset(counts)
        and set(counts).issubset(allowed)
    )
    require(all(type(v) is int and 0 <= v <= maximum for v in counts.values()))


def strict_json(message):
    def unique(pairs):
        value = {}
        for key, item in pairs:
            require(key not in value)
            value[key] = item
        return value

    require(isinstance(message, str) and len(message.encode("utf-8")) <= 16384)
    return json.loads(
        message, object_pairs_hook=unique, parse_constant=lambda _: require(False)
    )


def result_projection(events, selected):
    candidates = []
    for event in events:
        try:
            value = strict_json(event["message"])
        except (ValueError, KeyError, TypeError):
            continue
        if isinstance(value, dict) and ("caseId" in value or "operation" in value):
            candidates.append(value)
    require(len(candidates) == 1)
    value = candidates[0]
    operation = selected.get("operation", "erase")
    require(value.get("execute") is selected["execute"])
    if operation == "erase":
        require(
            value.get("caseId") == selected["caseId"]
            and value.get("tombstone") == f"erased:{selected['caseId']}"
        )
        metadata = {"caseId", "execute", "tombstone"}
        count_keys = COUNT_FIELDS | OPTIONAL_COUNT_FIELDS
        binding = {}
    else:
        target = "decisionSetId" if operation == "retention" else "manifestId"
        metadata = {
            "operation",
            "execute",
            target,
            "schemaVersion",
            "objectVersion",
            "manifestDigest",
        }
        count_keys = RETENTION_COUNT_FIELDS
        require(
            value.get("operation") == operation
            and value.get(target) == selected[target]
            and type(value.get("schemaVersion")) is int
            and value["schemaVersion"] == 1
            and isinstance(value.get("objectVersion"), str)
            and re.fullmatch(OBJECT_VERSION, value["objectVersion"])
            and value["objectVersion"] != "null"
            and isinstance(value.get("manifestDigest"), str)
            and re.fullmatch(MANIFEST_DIGEST, value["manifestDigest"])
        )
        binding = {k: value[k] for k in binding_keys(selected)}
        # Only first retention preview discovers immutable object metadata.
        require(all(value[k] == selected[k] for k in binding if k in selected))
    require(set(value).issubset(metadata | count_keys) and metadata.issubset(value))
    counts = {k: v for k, v in value.items() if k in count_keys}
    validate_counts(counts, operation)
    return {**binding, "counts": counts}


def result_counts(events, selected):
    # Kept for real-CLI compatibility tests and legacy erase images.
    return result_projection(events, selected)["counts"]


def validate_request(request):
    operation = request["operation"]
    require(operation in ("erase", "retention", "replay"))
    target = binding_keys(request)[1]
    require(re.fullmatch(UUID, request[target]))
    require(re.fullmatch("[A-Za-z0-9][A-Za-z0-9:_-]{0,199}", request["operatorId"]))
    fields = {"operation", "operatorId", target}
    if operation == "replay":
        fields.update(binding_keys(request))
        validate_binding(request)
    require(set(request) == fields)


def validate_binding(request):
    require(type(request["schemaVersion"]) is int and request["schemaVersion"] == 1)
    require(
        re.fullmatch(OBJECT_VERSION, request["objectVersion"])
        and request["objectVersion"] != "null"
    )
    require(re.fullmatch(MANIFEST_DIGEST, request["manifestDigest"]))


def bind_preview(preview, binding, run, now):
    require(preview["binding"] == binding and preview["run"] != run)
    require(0 <= now - preview["completed"] < 86400)
    require(preview["execute"] is False)
    return {k: v for k, v in preview["result"].items() if k != "counts"}


def approved_preview(path, run):
    require(os.environ["GITHUB_RUN_ATTEMPT"] == "1")
    print("Waiting up to five minutes for the operator's private claim.", flush=True)
    name = f"{path}/claimed"
    for _ in range(30):
        response = aws("ssm", "get-parameters", Names=[name], WithDecryption=True)
        if response["Parameters"]:
            (item,) = response["Parameters"]
            require(item["Name"] == name and item["Type"] == "SecureString")
            claim = strict_json(item["Value"])
            require(claim["run"] == run)
            return claim["preview"]
        require(response["InvalidParameters"] == [name])
        time.sleep(10)
    raise TimeoutError()


def privacy(lab):
    request_id = os.environ["REQUEST"]
    require(re.fullmatch(UUID, request_id) and lab.stage == "live")
    path = f"{lab.path}/privacy/{request_id}"
    results = f"{lab.path}/results/privacy/{request_id}"
    request = parameter(f"{path}/request", private=True)
    validate_request(request)
    release = lab.current()
    arn = release["privacy"]
    definition = task_definition(arn)
    (container,) = definition["containerDefinitions"]
    require(
        definition["family"] == f"{lab.repo}-privacy" and container["name"] == "privacy"
    )
    require(definition["taskRoleArn"].endswith(f":role/{lab.repo}-task"))
    require(
        container["entryPoint"] == ["/sbin/tini", "--", "node", "scripts/privacy.mjs"]
    )
    require(container["image"] == release["image"] and not container.get("secrets"))
    require(not container.get("environmentFiles") and not container.get("mountPoints"))
    run = os.environ["GITHUB_RUN_ID"]
    binding = {
        "request": request,
        "release": release,
        "workflow": os.environ["GITHUB_SHA"],
        "actor": os.environ["GITHUB_ACTOR"],
    }
    mode = os.environ["OPERATION"]
    require(mode in ("preview", "execute"))
    execute = mode == "execute"
    selected = {**request, "execute": execute}
    if execute:
        preview = approved_preview(path, run)
        require(parameter(f"{results}/preview", private=True) == preview)
        require(parameter(f"{path}/request", private=True) == request)
        require(lab.current() == release)
        selected.update(bind_preview(preview, binding, run, time.time()))

    task_id = lab.run(arn, "privacy", command_arguments(selected))
    for _ in range(12):
        events = aws(
            "logs",
            "get-log-events",
            logGroupName=f"/ecs/lab-{lab.target}",
            logStreamName=f"privacy/privacy/{task_id}",
            startFromHead=True,
        )["events"]
        if events:
            break
        time.sleep(5)
    result = result_projection(events, selected)
    evidence = {
        "run": run,
        "binding": binding,
        "completed": int(time.time()),
        "execute": execute,
        "result": result,
    }
    save(f"{results}/{mode}", evidence, private=True)
    print("Validated the private operation result.")


if __name__ == "__main__":
    main(privacy)
