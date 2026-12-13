import {
  parseRetentionCommand,
  retentionOperator,
  retentionUuid,
} from "../src/modules/privacy/core/models/retention.ts";
import type { RetentionCommand } from "../src/modules/privacy/core/models/retention.ts";

// Defence in depth after Node startup, before database service imports. The main-
// only OIDC role and reviewed command-override-only dispatcher are the boundary.
// Platform AWS_/ECS_ metadata is expected; loader and credential overrides are not.
const deniedEnvironment = new Set([
  "AWS_ACCESS_KEY_ID",
  "AWS_ACCESS_KEY",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SECRET_KEY",
  "AWS_SESSION_TOKEN",
  "AWS_SECURITY_TOKEN",
  "AWS_PROFILE",
  "AWS_DEFAULT_PROFILE",
  "AWS_CONFIG_FILE",
  "AWS_SHARED_CREDENTIALS_FILE",
  "AWS_SDK_LOAD_CONFIG",
  "AWS_ROLE_ARN",
  "AWS_ROLE_SESSION_NAME",
  "AWS_WEB_IDENTITY_TOKEN_FILE",
  "AWS_CONTAINER_CREDENTIALS_FULL_URI",
  "AWS_CONTAINER_AUTHORIZATION_TOKEN",
  "AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE",
  "AWS_CA_BUNDLE",
  "AWS_EC2_METADATA_SERVICE_ENDPOINT",
  "AWS_EC2_METADATA_SERVICE_ENDPOINT_MODE",
  "SSLKEYLOGFILE",
  "BASH_ENV",
  "ENV",
  "GCONV_PATH",
]);
const deniedPrefixes = ["BUN_", "LD_", "DYLD_", "PG", "OPENSSL_", "SSL_CERT_", "AWS_ENDPOINT_URL"];
if (
  Object.keys(process.env).some(
    (name) =>
      deniedEnvironment.has(name) ||
      deniedPrefixes.some((prefix) => name.startsWith(prefix)) ||
      (name.startsWith("NODE_") && name !== "NODE_ENV" && name !== "NODE_VERSION"),
  )
) {
  console.error(
    "Privacy environment refused. Use the reviewed task or a minimal owner environment.",
  );
  process.exit(1);
}

type Selection =
  | { kind: "cleanup" }
  | { kind: "erase"; caseId: string; operatorId: string; execute: boolean }
  | { kind: "retention"; command: RetentionCommand };
const args = process.argv.slice(2);
let selected: Selection;
try {
  if (args[0] === "cleanup" && args.length === 1) selected = { kind: "cleanup" };
  else if (
    args[0] === "erase" &&
    (args.length === 3 || (args.length === 4 && args[3] === "--execute"))
  )
    selected = {
      kind: "erase",
      caseId: retentionUuid.parse(args[1]),
      operatorId: retentionOperator.parse(args[2]),
      execute: args.length === 4,
    };
  else selected = { kind: "retention", command: parseRetentionCommand(args) };
} catch {
  console.error(
    "Usage in a minimal owner environment: node scripts/privacy.ts cleanup | erase <case-id> <operator-id> [--execute] | retention <set-id> <operator-id> [1 <object-version> <digest> --execute] | replay <manifest-id> <object-version> <digest> <operator-id> [--execute]. Deletion defaults to a dry run.",
  );
  process.exit(1);
}
const { validateHostedSettings } =
  await import("../src/modules/identity/core/rules/auth-config.server.ts");
validateHostedSettings(process.env);
const { database } = await import("../src/db/client.server.ts");
const { runApprovedErasure, runOwnerRetentionCommand } =
  await import("../src/modules/privacy/application/services/privacy-owner.server.ts");
const { runPrivacyMaintenance } =
  await import("../src/modules/privacy/application/services/retention-maintenance.server.ts");
const store = database();
try {
  const result =
    selected.kind === "cleanup"
      ? await runPrivacyMaintenance(store.db)
      : selected.kind === "erase"
        ? await runApprovedErasure(store.db, selected.caseId, selected.operatorId, selected.execute)
        : await runOwnerRetentionCommand(store.db, selected.command);
  console.info(JSON.stringify(result));
} catch {
  // Database errors can contain values from queries. Operators inspect the case
  // and runbook without printing credentials or personal fields into task logs.
  console.error(
    "Privacy job failed. Check the approved case, active custody and database role in the privacy runbook.",
  );
  process.exitCode = 1;
} finally {
  await store.client.end();
}
