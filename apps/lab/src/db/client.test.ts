import { expect, it, vi } from "vitest";

import { testDatabase } from "../testing/database.ts";
import { createDatabase } from "./client.server.ts";

it("releases idle service and worker connections and reconnects on the next query", async () => {
  const store = await testDatabase();
  const url = new URL(
    process.env.TEST_DATABASE_URL ??
      "postgres://jii_assets:local-assets-only@localhost:5433/jii_assets",
  );
  url.pathname = `/${store.name}`;
  vi.stubEnv("DB_IDLE_TIMEOUT_SECONDS", "1");
  const runtime = createDatabase(url.href);
  const worker = runtime.createSyncClient();
  try {
    const clients = [runtime.client, worker];
    const pids = await Promise.all(
      clients.map(async (client) => {
        expect(client.options.connect_timeout).toBe(60);
        return (await client`select pg_backend_pid() as pid`)[0].pid;
      }),
    );
    await expect
      .poll(
        async () => {
          const rows =
            await store.inspect`select pid from pg_stat_activity where pid in ${store.inspect(pids)}`;
          return rows.length;
        },
        { timeout: 5000 },
      )
      .toBe(0);
    for (const client of clients) expect((await client`select 1 as n`)[0].n).toBe(1);
  } finally {
    vi.unstubAllEnvs();
    await Promise.all([worker.end(), runtime.client.end()]);
    await store.dispose();
  }
});
