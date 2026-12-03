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
      /^(DO|WITH normalized_devices)|ADD CONSTRAINT "iot_devices_canonical_serial"/.test(statement),
    );
  expect(statements).toHaveLength(3);
  for (const statement of statements) {
    await tx.execute(sql.raw(statement));
  }
}

async function makeLegacyTable(tx: Transaction) {
  await tx.execute(sql`
    create temporary table iot_devices (
      id uuid primary key default gen_random_uuid(),
      serial_number text not null unique,
      thing_name text not null unique
    ) on commit drop
  `);
  await tx.execute(sql`
    create temporary table experiment_data_outbox
    (like public.experiment_data_outbox including all) on commit drop
  `);
}

describe("connected-device migration canonical MACs", () => {
  it("normalizes legacy MAC spellings and queues only devices whose serial changed", async () => {
    await db.transaction(async (tx) => {
      await makeLegacyTable(tx);
      await tx.execute(sql`
        insert into iot_devices (serial_number, thing_name) values
          ('58:CF:79:12:34:56', 'ambit_58:CF:79:12:34:56'),
          ('58-cf-79-12-34-57', 'ambit_58-cf-79-12-34-57'),
          ('58cf79123458', 'ambit_58cf79123458'),
          ('Field-Unit-AB', 'generic_Field-Unit-AB')
      `);
      await tx.execute(sql`
        insert into experiment_data_outbox (record_type, record_id, destination, next_attempt_at, claimed_at)
        select 'device', id, 'lakehouse', 'infinity',
          case when thing_name = 'ambit_58-cf-79-12-34-57' then timestamp '2026-01-01' end
        from iot_devices where serial_number in ('58:CF:79:12:34:56', '58-cf-79-12-34-57')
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
        { serial_number: "58cf79123458", thing_name: "ambit_58cf79123458" },
        { serial_number: "Field-Unit-AB", thing_name: "generic_Field-Unit-AB" },
      ]);
      expect(
        Array.from(
          await tx.execute(sql`
          select serial_number, record_type, destination, experiment_id,
            claimed_at is null as waiting, next_attempt_at <= now() at time zone 'UTC' as due
          from experiment_data_outbox join iot_devices on record_id = iot_devices.id
          order by serial_number, waiting
        `),
        ),
      ).toEqual([
        {
          serial_number: "58cf79123456",
          record_type: "device",
          destination: "lakehouse",
          experiment_id: null,
          waiting: true,
          due: true,
        },
        {
          serial_number: "58cf79123457",
          record_type: "device",
          destination: "lakehouse",
          experiment_id: null,
          waiting: false,
          due: false,
        },
        {
          serial_number: "58cf79123457",
          record_type: "device",
          destination: "lakehouse",
          experiment_id: null,
          waiting: true,
          due: true,
        },
      ]);
    });
  });

  it("rejects a collision with the canonical MAC in the database error", async () => {
    await expect(
      db.transaction(async (tx) => {
        await makeLegacyTable(tx);
        await tx.execute(sql`
        insert into iot_devices (serial_number, thing_name) values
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
