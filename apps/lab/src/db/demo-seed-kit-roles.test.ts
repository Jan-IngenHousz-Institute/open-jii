import { expect, it } from "vitest";

import { executeWorkflow } from "../modules/equipment/application/services/register-workflow.server.ts";
import { bootstrapTypes } from "../modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../modules/equipment/application/use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";
import { testDatabase } from "../testing/database.ts";
import { seedDemo } from "./demo-seed.server.ts";
import * as s from "./schema.ts";

it.each([false, true])(
  "registers an Ambyte kit after fresh demo seed (bootstrap=%s)",
  async (bootstrap) => {
    const store = await testDatabase();
    try {
      await seedDemo(store.db);
      if (bootstrap) {
        await bootstrapTypes(store.db);
        await bootstrapKitRules(store.db);
      }
      const types = await store.db.select().from(s.assetTypes);
      expect(types.find((type) => type.key === "ambyte")?.kitRole).toBe("gateway");
      expect(types.find((type) => type.key === "ambit")?.kitRole).toBe("child");
      const [location] = await store.db.select().from(s.locations).limit(1);
      const result = await executeWorkflow(
        store.db,
        { id: "system:seed", role: "user" },
        {
          action: "registerKit",
          ambyte: {
            serialNumber: "20:6E:F1:99:00:01",
            homeLocationId: location.id,
          },
          ambitSerials: ["3C:DC:75:99:00:01"],
        },
      );
      expect(result.tags).toEqual(["AMY-0013", "AMB-0241"]);
      const assets = await store.db.select().from(s.assets);
      expect(assets.find((asset) => asset.assetTag === result.tags[1])?.parentAssetId).toBe(
        assets.find((asset) => asset.assetTag === result.tags[0])?.id,
      );
    } finally {
      await store.dispose();
    }
  },
);
