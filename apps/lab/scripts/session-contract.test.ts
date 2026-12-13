import { execFileSync } from "node:child_process";
import { it } from "vitest";

it("loads the public session contract without a database or any environment settings", () => {
  execFileSync(
    process.execPath,
    ["--input-type=module", "-e", 'import { sessionSchema } from "@repo/api/session-contract";'],
    { env: {} },
  );
});
