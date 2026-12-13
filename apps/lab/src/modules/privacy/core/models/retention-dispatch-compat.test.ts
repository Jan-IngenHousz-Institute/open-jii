import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

import { parseRetentionCommand } from "./retention.ts";

// Layer 5 owns the Python privacy dispatcher.
it.skip("keeps dispatcher input guards aligned with the fixed CLI contract", () => {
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
      "-c",
      `
import json, os, sys
from unittest.mock import patch
sys.path.insert(0, 'infra/scripts')
import privacy_task as p
results=[]
for args in json.load(sys.stdin):
    operation=args[0]
    execute=args[-1]=='--execute'
    env={'GITHUB_EVENT_NAME':'workflow_dispatch','GITHUB_REPOSITORY':p.REPO,'GITHUB_REPOSITORY_ID':'1434277797',
         'GITHUB_REF':'refs/heads/main','GITHUB_SHA':'a'*40,'GITHUB_RUN_ID':'200','GITHUB_RUN_ATTEMPT':'1',
         'GITHUB_ACTOR':'synthetic-operator','PRIVACY_OPERATION':operation,'PRIVACY_EXECUTE':str(execute).lower(),
         'PRIVACY_SOURCE_SHA':'a'*40,'PRIVACY_IMAGE_DIGEST':'sha256:'+'b'*64,
         'PRIVACY_DRY_RUN_ID':'100','PRIVACY_DRY_RUN_ATTEMPT':'1'}
    if operation=='retention':
        env.update(PRIVACY_DECISION_SET_ID=args[1],PRIVACY_OPERATOR_ID=args[2])
        if execute: env.update(PRIVACY_SCHEMA_VERSION=args[3],PRIVACY_OBJECT_VERSION=args[4],PRIVACY_MANIFEST_DIGEST=args[5])
    else:
        env.update(PRIVACY_MANIFEST_ID=args[1],PRIVACY_OPERATOR_ID=args[4],PRIVACY_SCHEMA_VERSION='1',
                   PRIVACY_OBJECT_VERSION=args[2],PRIVACY_MANIFEST_DIGEST=args[3])
    with patch.dict(os.environ,env,clear=True), patch.object(p,'reviewed_source'):
        try: p.inputs(); results.append(True)
        except p.Refusal: results.append(False)
print(json.dumps(results))
`,
    ],
    { input: JSON.stringify(cases), encoding: "utf8", timeout: 10000 },
  );
  expect(actual.status).toBe(0);
  expect(actual.stderr).toBe("");
  expect(JSON.parse(actual.stdout)).toEqual(expected);
});
