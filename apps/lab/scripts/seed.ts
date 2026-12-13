import { database } from "../src/db/client.server.ts";
import { DemoSeedRefused, seedDemo } from "../src/db/demo-seed.server.ts";
import { bootstrapTypes } from "../src/modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../src/modules/equipment/application/use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";

type Database = ReturnType<typeof database>["db"];
type Output = Pick<Console, "info" | "error">;

export const productionRefusal = "Demo seeding is disabled in production";

// Returns the exit code. Expected refusals print one line; anything else still throws with its stack.
export async function runDemoSeed(db: Database, output: Output = console) {
  try {
    const seeded = await seedDemo(db);
    await bootstrapTypes(db);
    await bootstrapKitRules(db);
    output.info(
      seeded
        ? "Demo register seeded (no sign-in accounts or sessions created)"
        : "Demo seed skipped: the register already contains units; no demo rows written",
    );
    return 0;
  } catch (error) {
    if (!(error instanceof DemoSeedRefused)) throw error;
    output.error(error.message);
    return 1;
  }
}

if (import.meta.main) {
  if (process.env.NODE_ENV === "production") {
    console.error(productionRefusal);
    process.exitCode = 1;
  } else {
    const { db, client } = database();
    try {
      process.exitCode = await runDemoSeed(db);
    } finally {
      await client.end();
    }
  }
}
