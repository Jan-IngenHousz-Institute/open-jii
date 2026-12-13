import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

import { parseRetentionCommand } from "./retention.ts";

it("keeps dispatcher input guards aligned with the fixed CLI contract", () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const digest = "a".repeat(64);
  const cases: string[][] = [];
  for (const target of [
    id,
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
    "10000000-0000-0000-8000-000000000001",
    "10000000-0000-4000-7000-000000000001",
    `${id}\n`,
  ])
    cases.push(["retention", target, "admin"]);
  for (const operator of ["admin", "a".repeat(200), "a".repeat(201), "_admin", "admin\n"])
    cases.push(["retention", id, operator]);
  for (const version of [
    "version._~+/=-",
    "v".repeat(1024),
    "v".repeat(1025),
    "null",
    "v;sh",
    "v\n",
    "",
  ])
    cases.push(["replay", id, version, digest, "admin"]);
  for (const hash of [digest, "A".repeat(64), "a".repeat(63), `${digest}\n`])
    cases.push(["replay", id, "version-1", hash, "admin", "--execute"]);
  for (const schema of ["1", "01", "2"])
    cases.push(["retention", id, "admin", schema, "version-1", digest, "--execute"]);
  const expected = cases.map((args) => {
    try {
      parseRetentionCommand(args);
      return true;
    } catch {
      return false;
    }
  });
  const actual = spawnSync(
    "python3",
    [
      "-B",
      "-c",
      `
import json, sys
sys.path.insert(0, "../../.github/lab")
from privacy_task import command_arguments, validate_request
results=[]
for args in json.load(sys.stdin):
    operation=args[0]
    execute=args[-1]=='--execute'
    request=dict(operation=operation,operatorId=args[2 if operation=='retention' else 4])
    if operation=='retention':
        request.update(decisionSetId=args[1])
    else:
        request.update(manifestId=args[1],schemaVersion=1,objectVersion=args[2],manifestDigest=args[3])
    selected=dict(request,execute=execute)
    if execute and operation=='retention':
        selected.update(schemaVersion=int(args[3]),objectVersion=args[4],manifestDigest=args[5])
    try:
        validate_request(request)
        results.append(command_arguments(selected)==args)
    except ValueError:
        results.append(False)
print(json.dumps(results))
`,
    ],
    { input: JSON.stringify(cases), encoding: "utf8", timeout: 10000 },
  );
  expect(actual.status).toBe(0);
  expect(actual.stderr).toBe("");
  expect(JSON.parse(actual.stdout)).toEqual(expected);
});
