import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";

import { hostedFixture, hostedProcessArgs } from "../scripts/hosted-fixture.ts";
import * as s from "../src/db/schema.ts";
import { parseMarkdown } from "../src/lib/markdown-metadata.ts";
import { seedAuthorization } from "../src/modules/seeds/application/services/seed-authorization.server.ts";
import { runSeedCommand } from "../src/modules/seeds/application/services/seed-command.server.ts";
import { applyStockMovements } from "../src/modules/seeds/application/services/seed-stock.server.ts";
import { seedWrite } from "../src/modules/seeds/application/services/seed-store.server.ts";
import { registerGenotype } from "../src/modules/seeds/application/use-cases/register-genotype/register-genotype.server.ts";
import { registerLot } from "../src/modules/seeds/application/use-cases/register-lot/register-lot.server.ts";
import { testDatabase } from "../src/testing/database.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let server: ChildProcess | undefined;
let origin: string;
let cookie: string;
let genotype: { id: string; code: string };
let lot: { id: string; code: string; packetId: string };
const secret = randomUUID() + randomUUID();
const actor = { id: "seed-gate-member", accessStatus: "approved" };
const privateName = "Gate closure confidential fixture";
const gate = JSON.stringify({
  organizationId: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
  userIds: [actor.id],
});

async function stopServer() {
  const current = server;
  if (current?.exitCode !== null || current.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => current.kill("SIGKILL"), 3000);
    current.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    current.kill("SIGTERM");
  });
}
async function startServer(setting: string) {
  // Drain the old local task before asserting that the new policy is effective.
  await stopServer();
  const url = new URL(
    process.env.TEST_DATABASE_URL ??
      "postgres://jii_assets:local-assets-only@localhost:5433/jii_assets",
  );
  url.pathname = `/${store.name}`;
  server = spawn("node", hostedProcessArgs(), {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: new URL(origin).port,
      DATABASE_URL: url.href,
      ...hostedFixture,
      BETTER_AUTH_SECRET: secret,
      AUTH_PROVIDERS: "github",
      AUTH_GITHUB_CLIENT_ID: "seed-gate-local-fixture",
      AUTH_GITHUB_CLIENT_SECRET: "seed-gate-local-fixture",
      TELEMETRY_SOURCE: "disabled",
      NOTIFICATIONS_DELIVERY: "disabled",
      SEEDS_PILOT: setting,
    },
    stdio: process.env.CI ? "inherit" : "ignore",
  });
  await expect
    .poll(
      async () => {
        if (server?.exitCode !== null)
          throw new Error("Compiled server exited; run pnpm run build first");
        try {
          return (await fetch(`${origin}/api/health`)).status;
        } catch {
          return 0;
        }
      },
      { timeout: 30000 },
    )
    .toBe(200);
}

test.beforeAll(async () => {
  store = await testDatabase(3, true);
  const { data } = parseMarkdown(
    await readFile(new URL("../content/legal/terms.md", import.meta.url), "utf8"),
  );
  if (!data.version) throw new Error("Terms version missing");
  await store.db.insert(s.user).values({
    ...actor,
    name: "Gate member",
    email: "gate@example.invalid",
    emailVerified: true,
  });
  await store.db.insert(s.account).values({
    id: actor.id,
    userId: actor.id,
    providerId: "github",
    accountId: "38500001",
  });
  await store.db.insert(s.termsAcceptances).values({ userId: actor.id, version: data.version });
  const token = randomUUID();
  await store.db.insert(s.session).values({
    id: actor.id,
    userId: actor.id,
    token,
    authAccountId: actor.id,
    expiresAt: new Date(Date.now() + 3600000),
  });
  cookie = encodeURIComponent(
    `${token}.${createHmac("sha256", secret).update(token).digest("base64")}`,
  );
  const authorize = seedAuthorization(
    store.db,
    async () => actor,
    () => ({ SEEDS_PILOT: gate }),
  );
  genotype = await registerGenotype(store.db, authorize, {
    requestId: randomUUID(),
    name: privateName,
  });
  lot = await registerLot(store.db, authorize, {
    requestId: randomUUID(),
    genotypeId: genotype.id,
    stockUnit: "grams",
    originPlot: "001",
  });
  await seedWrite(store.db, authorize, (tx, scope) =>
    runSeedCommand(
      tx,
      scope,
      {
        requestId: randomUUID(),
        kind: "gate_fixture_stock",
        payload: { packetId: lot.packetId },
      },
      async (command) => ({
        result: { packetId: lot.packetId },
        apply: async () => {
          await applyStockMovements(tx, scope, command, [
            {
              id: randomUUID(),
              packetId: lot.packetId,
              unit: "grams",
              kind: "receipt",
              amount: "12.345",
              reason: "Disposable closure fixture",
            },
          ]);
        },
      }),
    ),
  );
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const address = socket.address();
  if (!address || typeof address === "string") throw new Error("No fixture port");
  origin = `http://127.0.0.1:${address.port}`;
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
});
test.afterAll(async () => {
  await stopServer();
  await store?.dispose();
});

async function facts() {
  return {
    genotypes:
      await store.inspect`select id,code,name,aliases,source_reference from seed_genotypes order by id`,
    lots: await store.inspect`select id,code,genotype_id,origin_plot from seed_lots order by id`,
    counters:
      await store.inspect`select organization_id,collection_id,kind,next_value from seed_counters order by kind`,
    packets:
      await store.inspect`select id,code,label_code,lot_id,stock_unit,balance from seed_packets order by id`,
    movements:
      await store.inspect`select id,packet_id,before_amount,after_amount,corrects_movement_id from seed_stock_movements order by id`,
    events:
      await store.inspect`select id,sequence,kind,lot_id,packet_id from seed_events order by sequence`,
    receipts:
      await store.inspect`select id,request_id,kind,payload_hash,result from seed_commands order by id`,
  };
}

test("closing Seeds refuses direct pages and RPC reads/writes while retaining stock and permanent records", async ({
  page,
}) => {
  await startServer(gate);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.context().addCookies([
    {
      name: "__Secure-jii-assets.session_token",
      value: cookie,
      domain: "127.0.0.1",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.goto(`${origin}/seeds`);
  await expect(page.getByRole("heading", { name: "Seeds", exact: true })).toBeVisible();
  const readResponse = page.waitForResponse(
    async (response) =>
      response.url().includes("/_serverFn/") &&
      response.request().method() === "GET" &&
      (await response.text()).includes(privateName),
  );
  await page.getByRole("link", { name: genotype.code, exact: true }).click();
  const readRequest = (await readResponse).request();
  await expect(page.getByRole("heading", { name: privateName, exact: true })).toBeVisible();
  await page.goto(`${origin}/seeds`);
  await page.getByRole("button", { name: "New genotype", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Name", { exact: true })
    .fill("Receipt replay closure fixture");
  const written = page.waitForResponse(
    (response) => response.url().includes("/_serverFn/") && response.request().method() === "POST",
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create genotype", exact: true })
    .click();
  const writeResponse = await written;
  expect(writeResponse.ok()).toBe(true);
  const writeRequest = writeResponse.request();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const before = await facts();
  expect(before.packets[0].balance).toBe("12.345");
  const [receipt] = await store.inspect<{ request_id: string }[]>`
		select c.request_id from seed_commands c
		join seed_genotypes g on g.id::text = c.result->>'id'
		where c.kind = 'genotype_create' and g.name = 'Receipt replay closure fixture'
	`;
  expect(receipt).toBeDefined();
  const originalBody = writeRequest.postData();
  if (!originalBody) throw new Error("Registration request body missing");
  expect(originalBody).toContain(receipt.request_id);
  const freshRequestId = randomUUID();
  // Preserve the valid native RPC serialization; only the command identity changes.
  const freshBody = originalBody.replaceAll(receipt.request_id, freshRequestId);
  expect(freshBody).toContain(freshRequestId);
  expect(freshBody).not.toContain(receipt.request_id);
  expect(
    await store.inspect`select id from seed_commands where request_id = ${freshRequestId}`,
  ).toHaveLength(0);

  await startServer(JSON.stringify({ mode: "closed" }));
  const closed = await page.goto(`${origin}/seeds/lots/${lot.code}`);
  await expect(
    page.getByRole("heading", { name: "Seeds are unavailable", exact: true }),
  ).toBeVisible();
  const html = await closed?.text();
  expect(html).not.toContain(privateName);
  expect(html).not.toContain(lot.packetId);
  const headers = {
    "x-tsr-serverFn": "true",
    accept: "application/json",
    origin: hostedFixture.BETTER_AUTH_URL,
    cookie: `__Secure-jii-assets.session_token=${cookie}`,
  };
  const read = await page.request.get(readRequest.url(), { headers });
  expect(await read.text()).toContain("Seeds are unavailable");
  expect(await read.text()).not.toContain(privateName);
  const write = await page.request.post(writeRequest.url(), {
    headers: { ...headers, "content-type": "application/json" },
    data: writeRequest.postData(),
  });
  expect(await write.text()).toContain("Seeds are unavailable");
  expect(await facts()).toEqual(before);
  const freshWrite = await page.request.post(writeRequest.url(), {
    headers: { ...headers, "content-type": "application/json" },
    data: freshBody,
  });
  expect(await freshWrite.text()).toContain("Seeds are unavailable");
  expect(await facts()).toEqual(before);
  await page.goto(`${origin}/assets`);
  await expect(page.getByRole("heading", { name: "Assets", exact: true })).toBeVisible();

  await startServer(gate);
  await page.goto(`${origin}/seeds/lots/${lot.code}`);
  await expect(page.getByRole("heading", { name: `Lot ${lot.code}`, exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", {
      name: `${privateName} · ${genotype.code}`,
      exact: true,
    }),
  ).toBeVisible();
  expect(await facts()).toEqual(before);
  expect(pageErrors).toEqual([]);
});
