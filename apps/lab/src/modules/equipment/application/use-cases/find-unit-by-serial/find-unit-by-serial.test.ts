import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";

import { assets, assetTypes } from "../../../../../db/schema.ts";
import { testDatabase } from "../../../../../testing/database.ts";
import { resolveDeviceAsset } from "./find-unit-by-serial.server.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  store = await testDatabase();
  for (const [key, serial, tag] of [
    ["ambyte", "20:6E:F1:FA:79:9C", "AMBYTE-1"],
    ["multispeq", "03:25:05:ab", "MSQ-1"],
    ["ambit", "AA:BB:CC:DD:EE:FF", "AMBIT-1"],
  ]) {
    const [type] = await store.db
      .insert(assetTypes)
      .values({ key, name: key, labelPrefix: key })
      .returning();
    await store.db.insert(assets).values({ assetTag: tag, typeId: type.id, serialNumber: serial });
  }
});
afterAll(async () => {
  await store?.dispose();
});

it("resolves canonical and compact six-byte identities and four-byte MultispeQs", async () => {
  for (const identifier of ["20:6e:f1:fa:79:9c", "206EF1FA799C", " 20:6E:F1:FA:79:9C "]) {
    expect(await resolveDeviceAsset(store.db, identifier)).toBe("AMBYTE-1");
  }
  expect(await resolveDeviceAsset(store.db, "03:25:05:AB")).toBe("MSQ-1");
  expect(await resolveDeviceAsset(store.db, "aabbccddeeff")).toBe("AMBIT-1");
});

it("returns no match for unknown or invalid identities", async () => {
  for (const identifier of [
    "",
    "unknown",
    "00:00:00:00",
    "00:00:00:00:00:00",
    "032505ab",
    "' OR 1=1",
    "AA-BB-CC-DD-EE-FF",
  ]) {
    expect(await resolveDeviceAsset(store.db, identifier)).toBeNull();
  }
});

it("does not choose between two device families sharing a MAC", async () => {
  const [type] = await store.db.select().from(assetTypes).where(eq(assetTypes.key, "ambyte"));
  await store.db.insert(assets).values({
    assetTag: "COLLISION",
    typeId: type.id,
    serialNumber: "AA:BB:CC:DD:EE:FF",
  });
  expect(await resolveDeviceAsset(store.db, "AA:BB:CC:DD:EE:FF")).toBeNull();
});
