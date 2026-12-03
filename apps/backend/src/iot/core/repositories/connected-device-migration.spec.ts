import { readFile } from "node:fs/promises";

import { db, sql } from "@repo/database";
import type { Transaction } from "@repo/database";

const migration = new URL(
  "../../../../../../packages/database/postgres/migrations/0072_connected_device_registration.sql",
  import.meta.url,
);

async function applySerialMigration(tx: Transaction) {
  const statements = (await readFile(migration, "utf8"))
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) =>
      /^(DO|UPDATE)|ADD CONSTRAINT "iot_devices_canonical_serial"/.test(statement),
    );
  expect(statements).toHaveLength(3);
  for (const statement of statements) {
    await tx.execute(sql.raw(statement));
  }
}

async function makeLegacyTable(tx: Transaction) {
  await tx.execute(sql`
    create temporary table iot_devices (
      serial_number text not null unique,
      thing_name text not null unique
    ) on commit drop
  `);
}

describe("connected-device migration canonical MACs", () => {
  it("normalizes legacy MAC spellings and preserves Thing names and non-MAC serials", async () => {
    await db.transaction(async (tx) => {
      await makeLegacyTable(tx);
      await tx.execute(sql`
        insert into iot_devices values
          ('58:CF:79:12:34:56', 'ambit_58:CF:79:12:34:56'),
          ('58-cf-79-12-34-57', 'ambit_58-cf-79-12-34-57'),
          ('Field-Unit-AB', 'generic_Field-Unit-AB')
      `);
      await applySerialMigration(tx);
      expect(
        Array.from(
          await tx.execute(sql`
        select serial_number, thing_name from iot_devices order by serial_number
      `),
        ),
      ).toEqual([
        { serial_number: "58cf79123456", thing_name: "ambit_58:CF:79:12:34:56" },
        { serial_number: "58cf79123457", thing_name: "ambit_58-cf-79-12-34-57" },
        { serial_number: "Field-Unit-AB", thing_name: "generic_Field-Unit-AB" },
      ]);
    });
  });

  it("rejects a collision with the canonical MAC in the database error", async () => {
    await expect(
      db.transaction(async (tx) => {
        await makeLegacyTable(tx);
        await tx.execute(sql`
        insert into iot_devices values
          ('58:CF:79:12:34:56', 'ambit_58:CF:79:12:34:56'),
          ('58cf79123456', 'multispeq_58cf79123456')
      `);
        await applySerialMigration(tx);
      }),
    ).rejects.toMatchObject({
      cause: {
        message: "Cannot normalize IoT device serials: multiple registrations use MAC 58cf79123456",
      },
    });
  });
});
