// Writes a routes-only copy of the contract for the browser. The oRPC client
// needs each procedure's route, not its schemas, which would otherwise ship zod
// and every schema in the API to every page.
import { minifyContractRouter } from "@orpc/contract";
import fs from "node:fs";
import path from "node:path";

import { contract } from "../dist/contract.js";

const dist = path.join(import.meta.dirname, "..", "dist");

// Unchanged files are left alone, so a dev rebuild that keeps the routes does not reload the web app.
function writeIfChanged(file, lines) {
  const target = path.join(dist, file);
  const content = lines.join("\n");
  if (fs.existsSync(target) && fs.readFileSync(target, "utf8") === content) {
    return;
  }
  fs.writeFileSync(target, content);
}

writeIfChanged("contract-routes.js", [
  `export const contractRoutes = ${JSON.stringify(minifyContractRouter(contract))};`,
  "",
]);

writeIfChanged("contract-routes.d.ts", [
  'import type { AnyContractRouter } from "@orpc/contract";',
  "",
  "export declare const contractRoutes: AnyContractRouter;",
  "",
]);
