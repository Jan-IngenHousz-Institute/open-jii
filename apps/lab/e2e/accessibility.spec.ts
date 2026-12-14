import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import type { Locator, Page, Route } from "@playwright/test";
import { eq } from "drizzle-orm";
import jsQR from "jsqr";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";

import { hostedFixture, hostedProcessArgs } from "../scripts/hosted-fixture.ts";
import { seedDemo } from "../src/db/demo-seed.server.ts";
import * as s from "../src/db/schema.ts";
import { parseMarkdown } from "../src/lib/markdown-metadata.ts";
import { analyticsPage } from "../src/modules/analytics/core/models/analytics-events.ts";
import { bootstrapTypes } from "../src/modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../src/modules/equipment/application/use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";
import { defaultKitParameters } from "../src/modules/equipment/core/models/kit-rule.ts";
import { seedAuthorization } from "../src/modules/seeds/application/services/seed-authorization.server.ts";
import { runSeedCommand } from "../src/modules/seeds/application/services/seed-command.server.ts";
import { applyStockMovements } from "../src/modules/seeds/application/services/seed-stock.server.ts";
import { seedWrite } from "../src/modules/seeds/application/services/seed-store.server.ts";
import { confirmSowings } from "../src/modules/seeds/application/use-cases/confirm-sowings/confirm-sowings.server.ts";
import { createTrial } from "../src/modules/seeds/application/use-cases/create-trial/create-trial.server.ts";
import { prepareMetadataSheet } from "../src/modules/seeds/application/use-cases/prepare-metadata-sheet/prepare-metadata-sheet.server.ts";
import { saveSowingDraft } from "../src/modules/seeds/application/use-cases/save-sowing-draft/save-sowing-draft.server.ts";
import { seedImportColumns, seedImportTemplate } from "../src/modules/seeds/core/models/import.ts";
import { testDatabase } from "../src/testing/database.ts";
import { connectOpenjii, startOpenjiiMembership } from "../src/testing/openjii-membership.ts";
import {
  consent,
  installRecorder,
  interceptAnalytics,
  token as analyticsToken,
} from "./analytics-browser.ts";
import { inspectIncompleteContrast } from "./contrast.ts";

let store: Awaited<ReturnType<typeof testDatabase>>;
let server: ChildProcess | undefined;
let origin: string;
let openjiiCertificate: string;
let organizationId: string;
let metadataTrialPath: string;
const secret = randomUUID() + randomUUID();
const cookies = new Map<string, string>();
let openjii: Awaited<ReturnType<typeof startOpenjiiMembership>>;
let adminOpenjii: ReturnType<typeof openjii.session>;

// Administration needs live JII membership from the request's own openJII
// session. The production-mode server only accepts an HTTPS openJII
// API, so a loopback fixture serves a throwaway certificate that only the
// spawned server trusts. Nothing here reaches the real openJII.
async function startLocalOpenjii() {
  const directory = new URL("../.local/a11y-openjii/", import.meta.url);
  await mkdir(directory, { recursive: true });
  const key = new URL("key.pem", directory).pathname;
  const cert = new URL("cert.pem", directory).pathname;
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  openjii = await startOpenjiiMembership({
    cookieName: hostedFixture.OPENJII_SESSION_COOKIE,
    tls: {
      key: await readFile(key, "utf8"),
      cert: await readFile(cert, "utf8"),
    },
  });
  return cert;
}

test.beforeAll(async () => {
  // Playwright runs in Node, outside Vite's Markdown ?raw import transform.
  const { data } = parseMarkdown(
    await readFile(new URL("../content/legal/terms.md", import.meta.url), "utf8"),
  );
  if (!data.version?.trim()) throw new Error("Published terms need a version");
  store = await testDatabase();
  await seedDemo(store.db);
  await bootstrapTypes(store.db);
  await bootstrapKitRules(store.db);
  for (const role of ["admin", "member", "pending"]) {
    const id = `a11y-${role}`;
    await store.db.insert(s.user).values({
      id,
      name: `Accessibility ${role}`,
      email: `${role}@example.invalid`,
      emailVerified: true,
      role: role === "admin" ? "admin" : "user",
      accessStatus: role === "pending" ? "pending" : "approved",
    });
    await store.db.insert(s.account).values({
      id,
      userId: id,
      providerId: "github",
      accountId: String(10000 + cookies.size),
    });
    await store.db.insert(s.termsAcceptances).values({ userId: id, version: data.version });
    const token = randomUUID();
    await store.db.insert(s.session).values({
      id,
      userId: id,
      token,
      expiresAt: new Date(Date.now() + 3_600_000),
      // Signed in with GitHub; the administrator also connected openJII below.
      authAccountId: id,
    });
    cookies.set(
      role,
      encodeURIComponent(`${token}.${createHmac("sha256", secret).update(token).digest("base64")}`),
    );
  }
  const { subject } = await connectOpenjii(store.db, "a11y-admin", "a11y-admin");
  openjiiCertificate = await startLocalOpenjii();
  adminOpenjii = openjii.session(subject);
  const [collection] = await store.db.select().from(s.seedCollections);
  const owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: "a11y-member",
  };
  const [genotype] = await store.db
    .insert(s.seedGenotypes)
    .values({
      ...owner,
      code: "G-A11Y",
      name: "Accessibility genotype",
    })
    .returning();
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({
      ...owner,
      code: "L-A11Y",
      genotypeId: genotype.id,
    })
    .returning();
  await store.db.insert(s.seedPackets).values({
    ...owner,
    code: "P-A11Y",
    lotId: lot.id,
    labelCode: "S01234567",
    stockUnit: "grams",
  });
  // Metadata preparations must not change the shared unknown-stock fixture.
  const [metadataLot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: "L-META", genotypeId: genotype.id })
    .returning();
  const [metadataPacket] = await store.db
    .insert(s.seedPackets)
    .values({
      ...owner,
      code: "P-META",
      lotId: metadataLot.id,
      labelCode: "S38200001",
      stockUnit: "grams",
      balance: "100",
    })
    .returning();
  const authorization = seedAuthorization(
    store.db,
    async () => ({ id: owner.actorId, accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: owner.organizationId,
        userIds: [owner.actorId],
      }),
    }),
  );
  const { trialId } = await createTrial(store.db, authorization, {
    requestId: randomUUID(),
    name: "Metadata accessibility trial",
    season: "Autumn 2026",
    site: "Example site",
    experimentReference: null,
  });
  metadataTrialPath = `/seeds/trials/${trialId}`;
  for (const identifier of ["001", "002"]) {
    const draft = await saveSowingDraft(store.db, authorization, {
      requestId: randomUUID(),
      trialId,
      draftId: null,
      version: null,
      identifier,
      replicate: "01",
      packetId: metadataPacket.id,
      unit: "grams",
      amount: "1",
      sownOn: "2026-11-13",
    });
    if (identifier === "001")
      await confirmSowings(store.db, authorization, {
        requestId: randomUUID(),
        trialId,
        drafts: [{ draftId: draft.draftId, version: draft.version }],
      });
  }
  await prepareMetadataSheet(store.db, authorization, {
    requestId: randomUUID(),
    trialId,
    fields: ["plot_id", "lot_code", "sowing_state"],
  });
  organizationId = collection.organizationId;
  ({ origin, server } = await startLab());
});

async function startLab(posthogKey = "") {
  const socket = createServer();
  await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const address = socket.address();
  if (!address || typeof address === "string") throw new Error("No local port");
  const port = address.port;
  await new Promise<void>((resolve, reject) =>
    socket.close((error) => (error ? reject(error) : resolve())),
  );
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn("node", hostedProcessArgs(), {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      DATABASE_URL: store.ownerUrl,
      ...hostedFixture,
      POSTHOG_KEY: posthogKey,
      BETTER_AUTH_SECRET: secret,
      AUTH_PROVIDERS: "github,openjii",
      AUTH_GITHUB_CLIENT_ID: "a11y-local-fixture",
      AUTH_GITHUB_CLIENT_SECRET: "a11y-local-fixture",
      OPENJII_FIXTURE_URL: openjii.environment.OPENJII_AUTH_URL,
      NODE_EXTRA_CA_CERTS: openjiiCertificate,
      TELEMETRY_SOURCE: "disabled",
      SEEDS_PILOT: JSON.stringify({
        organizationId,
        userIds: ["a11y-admin", "a11y-member"],
      }),
    },
    stdio: process.env.CI ? "inherit" : "ignore",
  });
  await expect
    .poll(
      async () => {
        if (server.exitCode !== null)
          throw new Error("Production server exited; run pnpm run build first");
        try {
          return (await fetch(`${origin}/api/health`)).status;
        } catch {
          return 0;
        }
      },
      { timeout: 30_000 },
    )
    .toBe(200);
  return { origin, server };
}

async function stopLab(server?: ChildProcess) {
  // oxlint-disable-next-line typescript/prefer-optional-chain -- Only attach exit listeners to a live child process during teardown.
  if (server && server.exitCode === null && server.signalCode === null) {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => server?.kill("SIGKILL"), 3000);
      server?.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      server?.kill("SIGTERM");
    });
  }
}

test.afterAll(async () => {
  await stopLab(workflowLab?.server);
  await stopLab(server);
  await openjii?.close();
  await store?.dispose();
});

// The administrator also sends its openJII session unless a test says otherwise.
async function signIn(page: Page, role?: string, withOpenjii = true, domain = "127.0.0.1") {
  await page.context().clearCookies();
  if (role) {
    const value = cookies.get(role);
    if (!value) throw new Error(`Unknown fixture role: ${role}`);
    await page.context().addCookies([
      {
        name: "__Secure-jii-assets.session_token",
        value,
        domain,
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      },
      ...(role === "admin" && withOpenjii
        ? [
            {
              name: adminOpenjii.name,
              value: adminOpenjii.token,
              // Chromium accepts a Secure cookie for loopback only by domain.
              domain,
              path: "/",
              httpOnly: true,
              secure: true,
              sameSite: "Lax" as const,
            },
          ]
        : []),
    ]);
  }
}

test("public navigation opens the dashboard and signed-in visitors skip login", async ({
  page,
}) => {
  await page.goto(origin);
  const navigation = page.getByRole("navigation", {
    name: "Public navigation",
  });
  const openLab = navigation.getByRole("link", { name: "Open Lab" });
  await expect(openLab).toHaveAttribute("href", "/dashboard");
  await openLab.click();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/login" && url.searchParams.get("redirect") === "/dashboard",
  );

  await signIn(page, "member");
  await page.goto(origin);
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Sign in", exact: true })).toHaveCount(0);
  await openLab.click();
  await expect(page.getByRole("heading", { name: "Instrument overview" })).toBeVisible();
  await page.goto(`${origin}/login`);
  await expect(page).toHaveURL(`${origin}/dashboard`);
  await page.goto(`${origin}/login?redirect=%2Faccount`);
  await expect(page).toHaveURL(`${origin}/account`);
});
test("closing the shortcut palette with no opener focuses the page content", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(`${origin}/assets`, { waitUntil: "networkidle" });
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Search equipment" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expect(page.locator("#equipment-content")).toBeFocused();
});

async function expectFieldContrast(field: Locator) {
  await expect(field).toBeVisible();
  const contrast = await field.evaluate((element) => {
    const canvas = document.createElement("canvas");
    canvas.width = 3;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    const style = getComputedStyle(element);
    const backgrounds: string[] = [];
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      backgrounds.unshift(getComputedStyle(parent).backgroundColor);
    }
    for (const color of backgrounds) {
      context.fillStyle = color;
      context.fillRect(0, 0, 3, 1);
    }
    context.fillStyle = style.backgroundColor;
    context.fillRect(1, 0, 1, 1);
    context.fillStyle = style.borderTopColor;
    context.fillRect(2, 0, 1, 1);
    const luminance = (x: number) => {
      const [r, g, b] = context.getImageData(x, 0, 1, 1).data;
      const linear = (channel: number) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    };
    const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    return Math.min(ratio(luminance(0), luminance(2)), ratio(luminance(1), luminance(2)));
  });
  expect(contrast, field.toString()).toBeGreaterThanOrEqual(3);
}

const invalidDevice = `/assets/by-device/${"x".repeat(101)}`;
function accessibilityRoutes() {
  return [
    [
      undefined,
      [
        "/",
        "/about",
        "/unlisted",
        "/how-it-works",
        "/contact",
        "/equipment",
        "/equipment/ambyte",
        "/equipment/ambit",
        "/equipment/minipar",
        "/equipment/multispeq",
        "/login",
        "/legal/privacy",
        "/legal/cookies",
        "/legal/terms",
        "/legal/subprocessors",
        "/legal/responsible-disclosure",
      ],
    ],
    [
      "admin",
      [
        "/assets",
        "/assets/AMB-0001",
        "/proposals/new",
        "/proposals",
        "/requests?tab=all",
        "/allocations",
        "/account",
        "/admin/users",
        "/admin/types",
        "/admin/reference",
        "/admin/import",
        "/admin/kit-rules",
        "/admin/sync",
        "/admin/privacy",
        "/admin/notifications",
        "/seeds",
        "/seeds/import",
        "/seeds/genotypes/G-A11Y",
        "/seeds/lots/L-A11Y",
        "/seeds/storage",
        metadataTrialPath,
      ],
    ],
    [
      "member",
      [
        invalidDevice,
        "/assets",
        "/proposals/new",
        "/requests?tab=all",
        "/admin/users",
        "/account",
        "/seeds",
        "/seeds/import",
        "/seeds/genotypes/G-A11Y",
        "/seeds/lots/L-A11Y",
        "/seeds/storage",
        metadataTrialPath,
      ],
    ],
    ["pending", ["/access", "/account", "/terms"]],
  ] as const;
}

for (const theme of ["light", "dark"]) {
  test(`input boundaries have 3:1 non-text contrast in ${theme} mode`, async ({ page }) => {
    await signIn(page, "member");
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    await page.goto(`${origin}/assets`);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    await expectFieldContrast(page.getByLabel("Search tag or serial"));
    await expectFieldContrast(page.getByRole("checkbox", { name: "Needs attention" }));
    await expectFieldContrast(page.getByRole("combobox", { name: "Type", exact: true }));
    await page.goto(`${origin}/account`);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    await expectFieldContrast(page.getByLabel("Note for the reviewer, optional"));
    await page.goto(`${origin}/seeds/lots/L-A11Y`);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    await expectFieldContrast(page.getByRole("combobox", { name: "Lifecycle", exact: true }));
  });
}

// Exercise portals that only open after writes inside the keyboard workflows.
// Their own content must disappear while an adjacent layout marker survives.
let workflowLab: Awaited<ReturnType<typeof startLab>> | undefined;
const recordings = new WeakMap<Page, Awaited<ReturnType<typeof interceptAnalytics>>>();
async function recordWorkflow(page: Page) {
  workflowLab ??= await startLab(analyticsToken);
  const local = workflowLab.origin;
  await page
    .context()
    .addCookies([{ name: consent, value: "1", domain: "127.0.0.1", secure: true, path: "/" }]);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === local ? route.continue() : route.abort(),
  );
  await emulateVisitor(page);
  await installRecorder(page);
  await markPortals(page);
  recordings.set(page, await interceptAnalytics(page));
  return local;
}

async function markPortals(page: Page) {
  await page.addInitScript(() => {
    const selector =
      "dialog,[role=dialog],[role=alertdialog],[role=menu],[role=listbox],[role=tooltip],[data-sonner-toast]";
    new MutationObserver((mutations) => {
      for (const change of mutations)
        for (const node of change.addedNodes) {
          if (!(node instanceof Element)) continue;
          for (const portal of node.matches(selector) ? [node] : node.querySelectorAll(selector)) {
            const child = portal.querySelector("*");
            if (child) {
              child.classList.add("replay-private-child");
              document.body.classList.add("replay-portal-opened");
            }
          }
        }
    }).observe(document, { subtree: true, childList: true });
  });
}

test.afterEach(async ({ page }) => {
  const traffic = recordings.get(page);
  if (!traffic) return;
  const replay = () =>
    JSON.stringify(traffic.bodies.filter((b) => b.path === "s/").map((b) => b.data));
  await expect.poll(() => replay().includes("replay-portal-opened"), { timeout: 10000 }).toBe(true);
  for (const value of [
    "replay-private-child",
    "Keyboard opening count",
    "Accessibility request",
    "Put away after counting",
    "Alex Researcher (demo)",
    "P-A11Y",
  ])
    expect(replay().includes(value), value).toBe(false);
  expect(traffic.unexpected).toEqual([]);
});

test.beforeEach(async ({ context }) => {
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
  );
});

// Exercise Better Auth under the actual NODE_ENV=production server. Its unit
// test environment deliberately skips native origin enforcement by default.
test("native auth trusts only the configured canonical origin even with forged forwarding headers", async ({
  request,
}) => {
  const endpoint = `${origin}/api/auth/sign-out`;
  for (const untrusted of [
    "https://equipment.openjii.org",
    "https://fixture.cloudfront.net",
    "https://lab.openjii.org.attacker.invalid",
  ]) {
    const response = await request.post(endpoint, {
      headers: {
        Origin: untrusted,
        Cookie: "__Secure-jii-assets.session_token=origin-check-fixture",
        "X-Forwarded-Host": new URL(hostedFixture.BETTER_AUTH_URL).host,
        "X-Forwarded-Proto": "https",
      },
      data: {},
    });
    expect(response.status(), untrusted).toBe(403);
  }
  const response = await request.post(endpoint, {
    headers: {
      Origin: hostedFixture.BETTER_AUTH_URL,
      Cookie: "__Secure-jii-assets.session_token=origin-check-fixture",
    },
    data: {},
  });
  expect(response.status()).toBe(200);
});

test("a saved administrator without live JII membership is refused administration and keeps ordinary pages", async ({
  page,
}) => {
  for (const refusal of ["no openJII session", "non-member"] as const) {
    await signIn(page, "admin", refusal === "non-member");
    if (refusal === "non-member") adminOpenjii.setRole(null);
    try {
      const admin = await page.goto(`${origin}/admin/users`);
      expect(admin?.status(), refusal).toBe(403);
      await expect(page.getByRole("heading", { name: "Administration unavailable" })).toBeVisible();
      await expect(page.getByText("Administration requires")).toBeVisible();
      const requests = await page.goto(`${origin}/requests?tab=all`);
      expect(requests?.status(), refusal).toBe(200);
    } finally {
      adminOpenjii.setRole("member");
    }
  }
  await signIn(page, "admin");
  expect((await page.goto(`${origin}/admin/users`))?.status()).toBe(200);
});

test("public keyboard focus contrasts with the brand chrome in both themes", async ({ page }) => {
  for (const theme of ["light", "dark"]) {
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    await page.goto(`${origin}/about`);
    const link = page
      .getByRole("navigation", { name: "Public navigation" })
      .getByRole("link")
      .first();
    await keyboardFocus(page, link);
    const contrast = await link.evaluate((element) => {
      const header = element.closest("header");
      if (!header) throw new Error("No header");
      const canvas = document.createElement("canvas");
      canvas.width = 2;
      canvas.height = 1;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas");
      context.fillStyle = getComputedStyle(header).backgroundColor;
      context.fillRect(0, 0, 2, 1);
      context.fillStyle = getComputedStyle(element).outlineColor;
      context.fillRect(1, 0, 1, 1);
      const luminance = (x: number) => {
        const [r, g, b] = context.getImageData(x, 0, 1, 1).data;
        const linear = (channel: number) => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
      };
      return (
        (Math.max(luminance(0), luminance(1)) + 0.05) /
        (Math.min(luminance(0), luminance(1)) + 0.05)
      );
    });
    expect(contrast, `${theme} public focus outline`).toBeGreaterThanOrEqual(3);
  }
});

test("incomplete contrast inspection detects a washed-out breadcrumb", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(`${origin}/assets`);
  const result = await audit(page);
  const before = await inspectIncompleteContrast(page, result);
  const muted = before.find((row) => row.foreground === "muted-foreground");
  expect(muted).toBeDefined();
  await page.evaluate(() =>
    document.documentElement.style.setProperty("--muted-foreground", "var(--background)"),
  );
  // The breadcrumb animates color changes; inspect its settled paint.
  await expect
    .poll(
      async () =>
        (await inspectIncompleteContrast(page, result)).find(
          (row) => row.selector === muted?.selector,
        )?.ratio,
    )
    .toBeLessThan(1.01);
  await page.evaluate(() => document.documentElement.style.removeProperty("--muted-foreground"));
  await expect
    .poll(
      async () =>
        (await inspectIncompleteContrast(page, result)).find(
          (row) => row.selector === muted?.selector,
        )?.ratio,
    )
    .toBeGreaterThanOrEqual(4.5);
});

async function audit(page: Page) {
  // A closed dialog's exiting scrim can briefly cover its replacement. Sample
  // settled paint, rather than an intermediate frame with transient contrast.
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().iterations))
        .map((animation) => animation.finished.catch(() => {})),
    );
  });
  return new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
}

for (const theme of ["light", "dark"]) {
  for (const width of [1280, 320]) {
    test(`WCAG 2.2 AA routes: ${theme} ${width}`, async ({ page }, testInfo) => {
      const failures: unknown[] = [];
      const checks: unknown[] = [];
      await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
      await page.setViewportSize({ width, height: 900 });
      for (const [role, paths] of accessibilityRoutes()) {
        await signIn(page, role);
        for (const path of paths) {
          const response = await page.goto(origin + path);
          expect(new URL(page.url()).pathname, `${role}: ${path}`).toBe(
            new URL(path, origin).pathname,
          );
          if (path === "/unlisted") {
            expect(response?.status()).toBe(404);
            await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
          } else if (path === invalidDevice) {
            expect(response?.status()).toBe(500);
            expect(await response?.text()).not.toMatch(
              /too_big|expected string|ZodError|stack trace/i,
            );
            await expect(
              page.getByRole("heading", { name: "Unable to load this page" }),
            ).toBeVisible();
            await expect(page.getByRole("button", { name: "Show Error" })).toHaveCount(0);
          } else {
            expect(response?.status()).toBe(
              role === "member" && path.startsWith("/admin") ? 403 : 200,
            );
          }
          await page.evaluate(() => document.fonts.ready);
          await expect(page.locator("html")).toHaveClass(new RegExp(theme));
          if (path === "/admin/reference") {
            for (const name of ["People", "Projects"]) {
              await expect(
                page.getByRole("region", { name, exact: true }).getByRole("table"),
              ).toBeVisible();
            }
          }
          if (path === metadataTrialPath) {
            await expect(
              page
                .getByRole("region", {
                  name: "Metadata downloads",
                  exact: true,
                })
                .getByRole("table"),
            ).toContainText("plot_id, lot_code, sowing_state");
            await page.getByRole("button", { name: "Download metadata", exact: true }).click();
            const dialog = page.getByRole("dialog", {
              name: "Download trial metadata",
            });
            await expect(
              dialog.getByRole("heading", {
                name: "1 eligible · 1 excluded plots",
              }),
            ).toBeVisible();
            await expect(dialog).toContainText("002");
            await expect(dialog.getByRole("checkbox", { checked: true })).toHaveCount(3);
            await dialog
              .getByRole("button", { name: "Download 1 row", exact: true })
              .scrollIntoViewIfNeeded();
            await page.screenshot({
              path: testInfo.outputPath(`metadata-${role}-${theme}-${width}.png`),
              fullPage: true,
            });
          }
          const result = await audit(page);
          const contrast = await inspectIncompleteContrast(page, result);
          checks.push({
            role: role ?? "anonymous",
            path,
            theme,
            width,
            violations: result.violations.length,
            incomplete: result.incomplete.map(({ id }) => id),
            incompleteDetails: result.incomplete,
            contrast,
          });
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth,
          );
          if (
            result.violations.length ||
            overflow ||
            contrast.some(
              (row) =>
                row.ratio < row.required ||
                row.opacity.length > 0 ||
                row.decorations.some((paint) => !paint.matchesBackground),
            )
          )
            failures.push({
              role,
              path,
              actualPath: new URL(page.url()).pathname,
              theme,
              width,
              overflow,
              contrast,
              violations: result.violations.map(({ id, nodes }) => ({
                id,
                nodes: nodes.map(({ target, failureSummary }) => ({
                  target,
                  failureSummary,
                })),
              })),
            });
          if (
            [
              "/assets/AMB-0001",
              "/proposals/new",
              "/requests?tab=all",
              "/account",
              "/admin/users",
              "/access",
            ].includes(path)
          )
            await page.screenshot({
              path: testInfo.outputPath(
                `${role ?? "anonymous"}-${theme}-${width}-${path.replaceAll(/[^a-z0-9]/gi, "-")}.png`,
              ),
              fullPage: true,
            });
          await writeFile(
            testInfo.outputPath("audit.json"),
            JSON.stringify({ checks, failures }, null, 2),
          );
        }
      }
      expect(failures).toEqual([]);
    });
  }
}

async function keyboardActivate(page: Page, name: string) {
  const target = page.getByRole("button", { name, exact: true });
  await keyboardFocus(page, target);
  await page.keyboard.press("Enter");
}

async function keyboardFocus(page: Page, target: Locator) {
  await target.waitFor({ state: "visible", timeout: 5000 });
  for (let i = 0; i < 150; i++) {
    if (await target.evaluate((node) => node === document.activeElement)) {
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error(`Control was unreachable by keyboard: ${await target.getAttribute("id")}`);
}

async function keyboardWrite(page: Page, label: string, value: string) {
  const dialog = page.getByRole("dialog");
  const field = (await dialog.count())
    ? dialog.getByLabel(label, { exact: true })
    : page.getByLabel(label, { exact: true });
  await keyboardFocus(page, field);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(value);
}

async function keyboardChoose(page: Page, label: string, option: string) {
  await keyboardFocus(page, page.getByRole("combobox", { name: label, exact: true }));
  await page.keyboard.press("Space");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.type(option.split(" ")[0]);
  await expect(page.getByRole("option", { name: option })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: label, exact: true })).toContainText(option);
}

async function keyboardDate(page: Page, label: string, date: Date) {
  const dialog = page.getByRole("dialog");
  const field = (await dialog.count())
    ? dialog.getByLabel(label, { exact: true })
    : page.getByLabel(label, { exact: true });
  await keyboardFocus(page, field);
  // Chromium date fields have month/day/year segments in the en-US test locale.
  // Arrow keys avoid mouse-only calendar interactions and locale-dependent typing.
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowLeft");
  for (let i = 0; i <= date.getUTCMonth(); i++) await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  for (let i = 0; i < date.getUTCDate(); i++) await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  for (let i = new Date().getUTCFullYear(); i <= date.getUTCFullYear(); i++)
    await page.keyboard.press("ArrowUp");
  await expect(page.getByLabel(label, { exact: true })).toHaveValue(
    date.toISOString().slice(0, 10),
  );
}

for (const theme of ["light", "dark"]) {
  for (const width of [1280, 320]) {
    test(`keyboard proposal submission and step focus: ${theme} ${width}`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, "member");
      await page.goto(`${origin}/proposals/new?instrument=multispeq`);
      await expect(page.locator("main.ph-no-capture")).toContainText("Title");
      await keyboardActivate(page, "Continue");
      await expect(page.getByRole("alert")).toContainText("Add a title, aim and setting");
      await keyboardWrite(page, "Title", "Accessible lab proposal");
      await keyboardWrite(page, "Aim, one line", "Measure leaf photosynthesis");
      await keyboardChoose(page, "Setting", "Lab");
      await keyboardDate(page, "Collect on", new Date(Date.now() + 86_400_000));
      await keyboardDate(page, "Return by", new Date(Date.now() + 7 * 86_400_000));
      await keyboardActivate(page, "Continue");
      await expect(page.getByRole("group", { name: "Scale", exact: true })).toBeFocused();
      await keyboardWrite(page, "Site name", "Accessible lab");
      await keyboardWrite(page, "Where, in words", "Plant physiology lab");
      await keyboardActivate(page, "Continue");
      await expect(page.getByRole("group", { name: "What to measure", exact: true })).toBeFocused();
      await keyboardActivate(page, "See the suggested kit");
      await expect(page.getByRole("group", { name: "Suggested kit", exact: true })).toBeFocused();
      await expect(audit(page).then((result) => result.violations)).resolves.toEqual([]);
      await keyboardActivate(page, "Continue");
      await expect(
        page.getByRole("group", { name: "Review and submit", exact: true }),
      ).toBeFocused();
      await keyboardActivate(page, "Submit proposal");
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: "Accessible lab proposal",
        }),
      ).toBeVisible();
      await expect(page.getByText("Submitted", { exact: true })).toBeVisible();
      const proposalUrl = page.url();
      await signIn(page, "admin");
      await page.goto(proposalUrl);
      await expect(audit(page).then((result) => result.violations)).resolves.toEqual([]);
    });
  }
}

test("keyboard skip, request validation and dialog focus restoration", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(`${origin}/requests?tab=all`);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#equipment-content")).toBeFocused();
  await keyboardActivate(page, "How requests work");
  await expect(page.getByRole("dialog", { name: "From request to checkout" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "How requests work" })).toBeFocused();
  await keyboardActivate(page, "Request instruments");
  await expect(page.getByRole("dialog", { name: "Request instruments" })).toBeVisible();
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press("Tab");
    expect(
      await page.getByRole("dialog").evaluate((node) => node.contains(document.activeElement)),
    ).toBe(true);
  }
  await keyboardActivate(page, "Save");
  await expect(page.getByRole("alert").filter({ hasText: "Requester is required" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Requester" })).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(page.getByRole("combobox", { name: "Requester" })).toBeFocused();
  await expect(page.getByRole("combobox", { name: "Requester" })).toHaveCSS(
    "outline-style",
    "solid",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Request instruments", exact: true }),
  ).toBeFocused();
});

test("keyboard search announces results and table sorting", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(`${origin}/assets`);
  await keyboardWrite(page, "Search tag or serial", "MSQ-0001");
  await expect(page.getByRole("status").filter({ hasText: "1 rows" })).toBeVisible();
  const heading = page
    .getByRole("columnheader")
    .filter({ has: page.getByRole("button", { name: "Asset", exact: true }) });
  await keyboardFocus(page, heading.getByRole("button"));
  await page.keyboard.press("Enter");
  await expect(heading).toHaveAttribute("aria-sort", "ascending");
  await keyboardFocus(page, page.getByRole("link", { name: "MSQ-0001", exact: true }));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("MSQ-0001");
});

test("keyboard privacy downloads for member and pending roles, and permission refusal", async ({
  page,
}) => {
  for (const role of ["member", "pending"]) {
    await signIn(page, role);
    await page.goto(`${origin}/account`);
    const download = page.waitForEvent("download");
    await keyboardActivate(page, "Download my data");
    expect((await download).suggestedFilename()).toBe("openjii-equipment-my-data.json");
    await expect(page.getByRole("status")).toContainText("Your download is ready");
  }
  await signIn(page, "member");
  const response = await page.goto(`${origin}/admin/users`);
  expect(response?.status()).toBe(403);
  await expect(page.getByRole("heading", { name: "Administrators only" })).toBeVisible();
  await keyboardFocus(page, page.getByRole("link", { name: "Return home" }));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${origin}/dashboard`);
});

for (const theme of ["light", "dark"]) {
  for (const width of [1280, 320]) {
    test(`keyboard request, approval, checkout and return: ${theme} ${width}`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
      await page.setViewportSize({ width, height: 900 });
      await signIn(page, "member");
      const workflowOrigin = await recordWorkflow(page);
      await page.goto(`${workflowOrigin}/requests?tab=all`);
      await keyboardActivate(page, "Request instruments");
      await keyboardChoose(page, "Requester", "Alex Researcher (demo)");
      await keyboardChoose(page, "Instrument type", "MultispeQ");
      await keyboardChoose(page, "Location", "Instrument store");
      const note = `Accessibility request ${theme} ${width}`;
      await keyboardWrite(page, "Notes", note);
      await expect(audit(page).then((result) => result.violations)).resolves.toEqual([]);
      await keyboardActivate(page, "Save");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      const card = page.getByRole("article").filter({ hasText: note });
      await expect(card).toBeVisible();
      await keyboardFocus(page, card.getByRole("button", { name: "Approve", exact: true }));
      await page.keyboard.press("Enter");
      await expect(card.getByRole("button", { name: "Fulfil" })).toBeVisible();
      await keyboardFocus(page, card.getByRole("button", { name: "Fulfil" }));
      await page.keyboard.press("Enter");
      const checkbox = page.getByRole("dialog").getByRole("checkbox").first();
      const unitLabel = await checkbox.getAttribute("id");
      expect(unitLabel).toBeTruthy();
      await keyboardFocus(page, checkbox);
      await page.keyboard.press("Space");
      const unitText = await page
        .getByRole("dialog")
        .locator(`label[for="${unitLabel}"]`)
        .innerText();
      const tag = unitText.split(" · ")[0].trim();
      await keyboardActivate(page, "Continue to checkout (1)");
      await expect(page.getByRole("dialog", { name: "Allocate", exact: true })).toBeVisible();
      await expect(audit(page).then((result) => result.violations)).resolves.toEqual([]);
      await keyboardActivate(page, "Save");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(card).toContainText("1 delivered · 0 remaining");
      await page.goto(`${workflowOrigin}/assets/${tag}`);
      await keyboardActivate(page, "Return");
      await keyboardChoose(page, "Condition", "good");
      await expect(audit(page).then((result) => result.violations)).resolves.toEqual([]);
      await keyboardActivate(page, "Save");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Return", exact: true })).toBeFocused();
      await expect(
        page.getByText("Returned in good condition", { exact: true }).first(),
      ).toBeVisible();
    });
  }
}

// A replay through Playwright's HTTP client needs the public origin for CSRF.
async function submitBeforeAbort(route: Route) {
  const response = await route.fetch({
    headers: {
      ...(await route.request().allHeaders()),
      origin: hostedFixture.BETTER_AUTH_URL,
    },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
}

test("keyboard seed storage setup, move, uncertain replay and history retention", async ({
  page,
}, testInfo) => {
  await signIn(page, "member");
  const workflowOrigin = await recordWorkflow(page);
  async function nativeChoose(label: string, value: string) {
    const select = page.getByLabel(label, { exact: true });
    const index = await select.evaluate(
      (node, text) =>
        [...(node as HTMLSelectElement).options].findIndex((option) => option.textContent === text),
      value,
    );
    expect(index).toBeGreaterThanOrEqual(0);
    await keyboardFocus(page, select);
    await page.keyboard.press("Home");
    for (let i = 0; i < index; i++) await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
  }
  async function create(kind: string, name: string, parent?: string) {
    await keyboardActivate(page, "Create storage place");
    await nativeChoose("Kind", kind);
    if (parent) await nativeChoose(kind === "Cabinet" ? "Room" : "Cabinet", parent);
    await keyboardWrite(page, "Name", name);
    await keyboardActivate(page, "Create place");
    await expect(page.getByRole("dialog")).toBeHidden();
  }
  for (const theme of ["light", "dark"])
    for (const width of [1280, 320]) {
      await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${workflowOrigin}/seeds/storage`);
      const room = `Room ${theme} ${width}`,
        cabinet = `${room} / Cabinet 01`,
        box = `${cabinet} / Box 001`;
      await create("Room", room);
      await create("Cabinet", "Cabinet 01", room);
      await create("Box", "Box 001", cabinet);
      await page.goto(`${workflowOrigin}/seeds/lots/L-A11Y`);
      const panel = page.getByRole("region", {
        name: "Storage for packet P-A11Y",
      });
      await keyboardActivate(page, "Move packet");
      await nativeChoose("Destination", box);
      await keyboardActivate(page, "Record move");
      await expect(page.getByRole("dialog").getByLabel("Reason", { exact: true })).toBeFocused();
      await keyboardWrite(page, "Reason", "Put away after counting");
      expect((await audit(page)).violations).toEqual([]);
      if (theme === "light" && width === 1280) {
        let lost = false;
        await page.route("**/*", async (route) => {
          if (
            !lost &&
            route.request().method() === "POST" &&
            !route.request().url().includes("/ingest/") &&
            route.request().url().startsWith(workflowOrigin)
          ) {
            await submitBeforeAbort(route);
            lost = true;
            await route.abort();
          } else await route.fallback();
        });
        await keyboardActivate(page, "Record move");
        await expect(page.getByRole("dialog")).toContainText("could not be confirmed");
        await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
        await expect(page.getByRole("dialog")).toContainText(`Current: ${box}`);
        // Exercise wraparound while the uncertain fields are disabled.
        await keyboardFocus(
          page,
          page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).last(),
        );
        await keyboardFocus(
          page,
          page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).first(),
        );
        const footerClose = page
          .getByRole("dialog")
          .getByRole("button", { name: "Close", exact: true })
          .first();
        await expect(footerClose).toBeEnabled();
        await expect(footerClose).toBeFocused();
        await page.keyboard.press("Enter");
        await keyboardActivate(page, "Retry move");
        await expect(
          page.getByRole("button", {
            name: "Retry same submission",
            exact: true,
          }),
        ).toBeEnabled();
        await keyboardActivate(page, "Retry same submission");
      } else await keyboardActivate(page, "Record move");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(panel).toContainText(box);
      await page.goto(`${workflowOrigin}/seeds/storage`);
      const section = page
        .locator("section")
        .filter({ has: page.getByRole("heading", { name: box, exact: true }) });
      await expect(section).toContainText("P-A11Y");
      await keyboardFocus(
        page,
        section.getByRole("button", {
          name: "Remove storage place",
          exact: true,
        }),
      );
      await page.keyboard.press("Enter");
      await keyboardActivate(page, "Remove place");
      await expect(page.getByRole("dialog")).toContainText("still holds packets");
      expect((await audit(page)).violations).toEqual([]);
      await page.keyboard.press("Escape");
      await page.goto(`${workflowOrigin}/seeds/lots/L-A11Y`);
      await keyboardActivate(page, "Move packet");
      await nativeChoose("Destination", "Not stored");
      await keyboardWrite(page, "Reason", "Moved to bench");
      await page.screenshot({
        path: testInfo.outputPath(`${theme}-${width}-move.png`),
        animations: "disabled",
      });
      await keyboardActivate(page, "Record move");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(panel).toContainText("Not stored");
      await page.goto(`${workflowOrigin}/seeds/storage`);
      await keyboardFocus(
        page,
        section.getByRole("button", {
          name: "Remove storage place",
          exact: true,
        }),
      );
      await page.keyboard.press("Enter");
      await keyboardActivate(page, "Remove place");
      await expect(page.getByRole("dialog")).toContainText("kept for history");
      await page.keyboard.press("Escape");
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
    }
});

test("keyboard wraps locked stock controls and retries the exact uncertain receipt", async ({
  page,
}) => {
  const [collection] = await store.db.select().from(s.seedCollections);
  const owner = {
    organizationId: collection.organizationId,
    collectionId: collection.id,
    actorId: "a11y-member",
  };
  const [lot] = await store.db
    .insert(s.seedLots)
    .values({ ...owner, code: "L-A11Y-STOCK" })
    .returning();
  await store.db.insert(s.seedPackets).values({
    ...owner,
    lotId: lot.id,
    code: "P-A11Y-STOCK",
    labelCode: "S01234568",
    stockUnit: "grams",
  });
  await signIn(page, "member");
  const workflowOrigin = await recordWorkflow(page);
  await page.goto(`${workflowOrigin}/seeds/lots/L-A11Y-STOCK`);
  await keyboardActivate(page, "Record stock");
  await keyboardWrite(page, "Amount received (grams)", "1.25");
  await keyboardWrite(page, "Reason", "Keyboard opening count");
  let lost = false;
  await page.route("**/*", async (route) => {
    if (
      !lost &&
      route.request().method() === "POST" &&
      !route.request().url().includes("/ingest/") &&
      route.request().url().startsWith(workflowOrigin)
    ) {
      await submitBeforeAbort(route);
      lost = true;
      await route.abort();
    } else await route.fallback();
  });
  await keyboardFocus(
    page,
    page.getByRole("dialog").getByRole("button", { name: "Record stock", exact: true }),
  );
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("could not be confirmed");
  const close = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true });
  await keyboardFocus(page, close.last());
  await expect(close.last()).toBeEnabled();
  await keyboardFocus(page, close.first());
  await expect(close.first()).toBeEnabled();
  await expect(close.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await keyboardActivate(page, "Retry stock record");
  await expect(
    page.getByRole("button", { name: "Retry same submission", exact: true }),
  ).toBeEnabled();
  await keyboardActivate(page, "Retry same submission");
  await expect(page.getByRole("dialog")).toBeHidden();
  const stock = page.getByRole("region", {
    name: "Stock for packet P-A11Y-STOCK",
  });
  await expect(stock).toContainText("1.25 grams");
  await expect(stock).toContainText("Stock history (1)");
});

test("seed stock status follows threshold edits, lifecycle and exact zero across reloads and URL filters", async ({
  page,
}, testInfo) => {
  const [collection] = await store.db.select().from(s.seedCollections);
  const [packet] = await store.db
    .select()
    .from(s.seedPackets)
    .where(eq(s.seedPackets.code, "P-A11Y"));
  const authorize = seedAuthorization(
    store.db,
    async () => ({ id: "a11y-member", accessStatus: "approved" }),
    () => ({
      SEEDS_PILOT: JSON.stringify({
        organizationId: collection.organizationId,
        userIds: ["a11y-member"],
      }),
    }),
  );
  const move = async (kind: "receipt" | "withdrawal") =>
    seedWrite(store.db, authorize, (tx, scope) =>
      runSeedCommand(
        tx,
        scope,
        {
          requestId: randomUUID(),
          kind: "status_browser_fixture",
          payload: { kind },
        },
        async (command) => ({
          result: { ok: true },
          apply: async () => {
            await applyStockMovements(tx, scope, command, [
              {
                id: randomUUID(),
                packetId: packet.id,
                unit: "grams",
                kind,
                amount: "0.3",
                reason: "Browser stock fixture",
              },
            ]);
          },
        }),
      ),
    );
  await move("receipt");
  await signIn(page, "admin");
  await page.goto(`${origin}/seeds`);
  const defaults = page.getByRole("region", {
    name: "Collection stock thresholds",
  });
  await defaults.getByLabel("Grams threshold (optional)", { exact: true }).fill("0.5");
  await defaults.getByLabel("Seeds threshold (optional, whole numbers)").fill("4");
  await defaults.getByLabel("Reason", { exact: true }).fill("Collection reserves");
  await defaults.getByRole("button", { name: "Save collection thresholds", exact: true }).click();
  await expect(defaults.getByLabel("Reason", { exact: true })).toHaveValue("");
  await signIn(page, "member");
  await page.goto(`${origin}/seeds/lots/L-A11Y`);
  const panel = page.getByRole("region", { name: "Stock and lifecycle" });
  await expect(panel.getByText("Low stock", { exact: true })).toBeVisible();
  await expect(panel.getByText("0.3 grams", { exact: true })).toBeVisible();
  await panel.getByLabel("Lifecycle", { exact: true }).selectOption("quarantined");
  await panel
    .locator("form")
    .filter({ has: page.getByLabel("Lifecycle", { exact: true }) })
    .getByLabel("Reason", { exact: true })
    .fill("Inspect this lot");
  await panel.getByRole("button", { name: "Save lifecycle", exact: true }).click();
  await expect(
    panel.getByText("Quarantined", { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await page.reload();
  await expect(panel.getByText("Low stock", { exact: true })).toBeVisible();
  await expect(panel.getByLabel("Lifecycle", { exact: true })).toHaveValue("quarantined");
  await page.screenshot({
    path: testInfo.outputPath("seed-low-quarantined.png"),
    fullPage: true,
  });
  expect((await audit(page)).violations).toEqual([]);
  await page.goto(`${origin}/seeds?stock=low`);
  await expect(page.getByRole("link", { name: "L-A11Y", exact: true })).toBeVisible();
  await page.getByLabel("Stock attention", { exact: true }).selectOption("used_up");
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await expect(page).toHaveURL(/stock=used_up/);
  await expect(page.getByRole("link", { name: "L-A11Y", exact: true })).toHaveCount(0);
  await move("withdrawal");
  await page.reload();
  await expect(page.getByRole("link", { name: "L-A11Y", exact: true })).toBeVisible();
  await page.getByLabel("Stock attention", { exact: true }).selectOption("low");
  await expect(page.getByLabel("Stock attention", { exact: true })).toHaveValue("low");
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await expect(page).toHaveURL(/stock=low/);
  await expect(page.getByRole("link", { name: "L-A11Y", exact: true })).toHaveCount(0);
  await page.goto(`${origin}/seeds/lots/L-A11Y`);
  await expect(panel.getByText("Used up", { exact: true })).toBeVisible();
  await expect(panel.getByLabel("Lifecycle", { exact: true })).toHaveValue("quarantined");
});

async function lockedDialogWrap(page: Page, submitName: string) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let intercepted = false;
  let finish = () => {};
  const handled = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const hold = async (route: Route) => {
    if (
      !intercepted &&
      route.request().method() === "POST" &&
      route.request().url().startsWith(origin)
    ) {
      intercepted = true;
      await held;
      try {
        await route.fulfill({
          status: 500,
          contentType: "text/plain",
          body: "Simulated save failure",
        });
      } finally {
        finish();
      }
    } else await route.fallback();
  };
  await page.route("**/*", hold);
  const dialog = page.getByRole("dialog");
  try {
    await keyboardFocus(page, dialog.getByRole("button", { name: submitName, exact: true }));
    await page.keyboard.press("Enter");
    await expect.poll(() => intercepted).toBe(true);
    await expect(dialog.locator("fieldset").first()).toHaveJSProperty("disabled", true);
    const close = dialog.getByRole("button", { name: "Close", exact: true }).last();
    await keyboardFocus(page, close);
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    // Radix reads each node.disabled; inherited :disabled alone misses the bug.
    expect(
      await dialog
        .locator("fieldset input, fieldset select, fieldset textarea, fieldset button")
        .evaluateAll((nodes) =>
          nodes.every((node) => "disabled" in node && node.disabled === true),
        ),
    ).toBe(true);
    await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeDisabled();
    release();
    await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeEnabled();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await keyboardFocus(page, close);
    await page.keyboard.press("Tab");
    await expect(
      dialog.locator("fieldset input, fieldset select, fieldset textarea, fieldset button").first(),
    ).toBeFocused();
    await keyboardFocus(page, dialog.getByRole("button", { name: "Cancel", exact: true }));
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
  } finally {
    release();
    if (intercepted) await handled;
    await page.unroute("**/*", hold);
  }
}

test("registration dialog mirrors its busy lock and wraps keyboard focus", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(`${origin}/seeds`);
  await keyboardActivate(page, "Register lot");
  await keyboardFocus(
    page,
    page.getByRole("dialog").getByLabel("Packet stock unit", { exact: false }),
  );
  await page.keyboard.press("g");
  await page.keyboard.press("Tab");
  await lockedDialogWrap(page, "Create lot and packet");
});

for (const kind of ["rule", "parameters", "consumable"] as const) {
  test(`kit ${kind} dialog mirrors its busy lock and wraps keyboard focus`, async ({ page }) => {
    await signIn(page, "admin");
    await page.goto(`${origin}/admin/kit-rules`);
    await keyboardActivate(
      page,
      kind === "rule" ? "Add rule" : kind === "parameters" ? "Edit parameters" : "Add consumable",
    );
    if (kind === "rule") {
      await page
        .getByRole("dialog")
        .getByLabel("Mapped type", { exact: true })
        .selectOption({ index: 1 });
      await page
        .getByRole("dialog")
        .getByLabel("Reason shown to the researcher", { exact: true })
        .fill("Focus regression fixture");
    }
    if (kind === "consumable") {
      await keyboardWrite(page, "Catalogue key", "focus_regression");
      await keyboardWrite(page, "Name", "Focus regression fixture");
    }
    await lockedDialogWrap(page, "Save changes");
  });
}

for (const [theme, width] of [
  ["light", 1280],
  ["dark", 320],
] as const) {
  test(`keyboard seed import preview, exact values and digest replay: ${theme} ${width}`, async ({
    page,
  }) => {
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "member");
    await page.goto(`${origin}/seeds/import`);
    const csv = (unit: string) =>
      seedImportTemplate +
      seedImportColumns
        .map((column) => {
          const values: Record<string, string> = {
            lot_code: `Import-${theme}-${width}-001a`,
            packet_code: `Packet-${theme}-${width}-01`,
            unit,
            opening_amount: "0",
            origin_plot: " 001a ",
          };
          return `"${(values[column] ?? "").replaceAll('"', '""')}"`;
        })
        .join(",") +
      "\n";
    await keyboardWrite(page, "CSV content", csv(""));
    await keyboardActivate(page, "Preview every row");
    await expect(page.getByText("unit is required: grams or seeds", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Import 0 new lots", exact: true }),
    ).toBeDisabled();
    await expect(audit(page).then((result) => result.violations)).resolves.toEqual([]);
    await keyboardWrite(page, "CSV content", csv("grams"));
    await keyboardActivate(page, "Preview every row");
    await expect(page.getByRole("button", { name: "Import 1 new lot", exact: true })).toBeEnabled();
    await keyboardFocus(page, page.getByText("All fields for line 4", { exact: true }));
    await page.keyboard.press("Enter");

    await expect(page.getByText(" 001a ", { exact: true }).first()).toBeVisible();
    await expect(audit(page).then((result) => result.violations)).resolves.toEqual([]);
    await keyboardActivate(page, "Import 1 new lot");
    await expect(
      page.getByText(
        "Imported 1 lot, 0 genotypes and 1 opening stock receipt. 0 matching lots left unchanged.",
        { exact: true },
      ),
    ).toBeVisible();

    await keyboardActivate(page, "Queue imported packet labels");
    await expect(page.getByRole("link", { name: "Labels (1)", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Labels (1)", exact: true }).click();
    await expect(page.locator(".seed-packet-label")).toBeVisible();
    await page.goto(`${origin}/seeds/import`);
    await keyboardWrite(page, "CSV content", csv("grams"));
    await keyboardActivate(page, "Preview every row");
    await expect(
      page.getByRole("heading", { name: "Already imported", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "No changes to import", exact: true }),
    ).toBeDisabled();
    await expect(
      page.getByRole("button", {
        name: "Queue imported packet labels",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(audit(page).then((result) => result.violations)).resolves.toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test("finder overflow refuses list and CSV and retains usable filters", async ({ page }) => {
  await signIn(page, "member");
  const [collection] = await store.db.select().from(s.seedCollections);
  await store.inspect`insert into seed_lots (organization_id,collection_id,actor_id,code,origin_trial) select ${collection.organizationId},${collection.id},'a11y-member','CAP-A11Y-' || lpad(i::text,5,'0'),'A11Y capacity' from generate_series(1,10001) i`;
  await page.goto(`${origin}/seeds?trial=A11Y%20capacity`);
  await expect(page.getByRole("alert")).toContainText(
    "Too many results; narrow the filters (maximum 10,000 lots).",
  );
  await expect(
    page.getByRole("button", { name: "Export matching lots", exact: true }),
  ).toBeDisabled();
  await page
    .getByLabel("Search genotypes, aliases, lot codes or plot identifiers", {
      exact: true,
    })
    .fill("CAP-A11Y-10001");
  await page.getByRole("button", { name: "Apply filters", exact: true }).click();
  await expect(page.getByRole("link", { name: "CAP-A11Y-10001", exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Export matching lots", exact: true }),
  ).toBeEnabled();
  await page.reload();
  await expect(page.getByRole("link", { name: "CAP-A11Y-10001", exact: true })).toBeVisible();
});

test("finder waits for hydration before accepting filter changes after reload", async ({
  page,
}) => {
  await signIn(page, "member");
  let intercepted = 0;
  let release = () => {};
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "script") {
      await route.continue();
      return;
    }
    intercepted++;
    await blocked;
    await route.continue();
  });
  try {
    await page.goto(`${origin}/seeds?stock=used_up`, { waitUntil: "commit" });
    const stock = page.getByLabel("Stock attention", { exact: true });
    await expect(stock).toBeVisible();
    await expect.poll(() => intercepted).toBeGreaterThan(0);
    await expect(stock).toBeDisabled();
    await expect(page.getByRole("button", { name: "Apply filters", exact: true })).toBeDisabled();
    release();
    await expect(stock).toBeEnabled();
    await stock.selectOption("low");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page).toHaveURL(/stock=low/);
    await expect(stock).toHaveValue("low");
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
});

async function decodeLabel(svg: Locator) {
  const { pixels, size } = await svg.evaluate((node) => {
    if (!(node instanceof SVGSVGElement)) throw new Error("Missing QR label");
    const canvas = document.createElement("canvas");
    const size = node.viewBox.baseVal.width * 4;
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No canvas");
    context.scale(4, 4);
    for (const path of node.querySelectorAll("path")) {
      context.fillStyle = getComputedStyle(path).fill;
      context.fill(new Path2D(path.getAttribute("d") ?? ""));
    }
    return { pixels: Array.from(context.getImageData(0, 0, size, size).data), size };
  });
  return jsQR(new Uint8ClampedArray(pixels), size, size)?.data;
}

test("printed equipment labels decode to the canonical asset URL", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(`${origin}/labels?tags=%5B%22AMB-0001%22%5D`);
  await page.emulateMedia({ media: "print" });
  expect(await decodeLabel(page.locator(".instrument-label svg"))).toBe(
    "https://lab.openjii.org/assets/AMB-0001",
  );
});

for (const width of [320, 1280]) {
  test(`seed labels queue, downloads, exact packet resolution and manual scan: ${width}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await signIn(page, "member");
    await page.goto(`${origin}/seeds/lots/L-A11Y`);

    await page.getByRole("button", { name: "Queue all packet labels", exact: true }).click();
    await expect(page.getByRole("link", { name: "Labels (1)", exact: true })).toBeVisible();
    const packetButton = page.getByRole("button", {
      name: "Queue P-A11Y label",
      exact: true,
    });
    await packetButton.click();
    await expect(packetButton).toBeEnabled();

    await page.getByRole("link", { name: "Labels (1)", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Label queue", exact: true })).toBeVisible();
    await expect(page.getByText("P-A11Y", { exact: true })).toBeVisible();
    await expect(page.locator(".seed-packet-label svg")).toHaveCount(1);
    expect((await audit(page)).violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath("seed-label-queue.png"),
      fullPage: true,
    });
    const csvDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download scan list (CSV)", exact: true }).click();
    const csv = await csvDownload;
    const csvPath = await csv.path();
    if (!csvPath) throw new Error("No CSV download");
    expect(await readFile(csvPath, "utf8")).toContain("https://lab.openjii.org/l/S01234567");
    const sheetDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download printable sheet", exact: true }).click();
    const sheet = await sheetDownload;
    const sheetPath = await sheet.path();
    if (!sheetPath) throw new Error("No sheet download");
    const html = await readFile(sheetPath, "utf8");
    expect(html).toContain("<svg");
    expect(html).toContain("S01234567");
    const paper = await page.context().newPage();
    await paper.setContent(html);
    await paper.emulateMedia({ media: "print" });
    expect(await decodeLabel(paper.locator(".seed-packet-label svg"))).toBe(
      "https://lab.openjii.org/l/S01234567",
    );
    const label = await paper.locator(".seed-packet-label").boundingBox();
    expect(label?.width).toBeCloseTo((62 * 96) / 25.4, 0);
    expect(label?.height).toBeCloseTo((28 * 96) / 25.4, 0);
    await paper.close();
    await page.reload();
    await expect(page.getByText("Your queue is empty.", { exact: false })).toBeVisible();

    await page.goto(`${origin}/seeds/genotypes/G-A11Y`);
    await page.getByRole("button", { name: "Queue genotype labels", exact: true }).click();
    await page.getByRole("link", { name: "Labels (2)", exact: true }).click();
    await expect(page.getByText("P-A11Y", { exact: true })).toBeVisible();
    await page.addInitScript(() => {
      Object.defineProperty(window, "BarcodeDetector", {
        value: undefined,
        configurable: true,
      });
    });
    await page.goto(`${origin}/seeds/scan`);
    await page.getByRole("button", { name: "Start camera", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("does not support camera");
    await page
      .getByLabel("Label code or QR URL", { exact: true })
      .fill(`https://${width === 320 ? "lab.openjii.org" : "equipment.openjii.org"}/l/S01234567`);
    await page.getByRole("button", { name: "Open label", exact: true }).click();
    const [packet] = await store.db
      .select({ id: s.seedPackets.id })
      .from(s.seedPackets)
      .where(eq(s.seedPackets.code, "P-A11Y"));
    await expect(page).toHaveURL(
      (url) => url.pathname === "/seeds/lots/L-A11Y" && url.hash === `#seed-packet-${packet.id}`,
    );
    await expect(page.locator(`#seed-packet-${packet.id}`)).toContainText("P-A11Y");
    await page.goto(`${origin}/seeds/scan`);
    await page
      .getByLabel("Label code or QR URL", { exact: true })
      .fill("https://other.openjii.org/assets/AMB-0001");
    await page.getByRole("button", { name: "Open label", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/seeds/scan`);
    await expect(page.getByRole("alert")).toContainText("Enter a seed label code");
    await page
      .getByLabel("Label code or QR URL", { exact: true })
      .fill("https://lab.dev.openjii.org/l/S01234567");
    await page.getByRole("button", { name: "Open label", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("This label belongs to the dev Lab.");
    await expect(page).toHaveURL(`${origin}/seeds/scan`);
    await page.getByLabel("Label code or QR URL", { exact: true }).fill("AMB-0001");
    await page.getByRole("button", { name: "Open label", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/assets/AMB-0001`);
  });
}

test("opaque seed resolver keeps sign-in and terms returns private and refuses missing/foreign access", async ({
  page,
}) => {
  await signIn(page);
  await page.goto(`${origin}/l/S01234567`);
  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get("redirect")).toContain("/l/S01234567");
  expect(await page.content()).not.toContain("P-A11Y");
  await signIn(page, "member");
  await store.db.delete(s.termsAcceptances).where(eq(s.termsAcceptances.userId, "a11y-member"));
  await page.goto(`${origin}/l/S01234567`);
  await expect(page).toHaveURL(/\/terms\?/);
  expect(new URL(page.url()).searchParams.get("redirect")).toContain("/l/S01234567");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Accept and continue", exact: true }).click();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/seeds/lots/L-A11Y" && url.hash.startsWith("#seed-packet-"),
  );
  await page.goto(`${origin}/l/SZZZZZZZZ`);
  await expect(page.getByRole("heading", { name: "Label unavailable", exact: true })).toBeVisible();
  expect(await page.content()).not.toContain("P-A11Y");
  await signIn(page, "pending");
  await page.goto(`${origin}/l/S01234567`);
  await expect(page.getByRole("heading", { name: "Label unavailable", exact: true })).toBeVisible();
  expect(await page.content()).not.toContain("P-A11Y");
});

test("seed scanner waits for hydration before accepting actions", async ({ page }) => {
  await signIn(page, "member");
  let intercepted = 0;
  let release = () => {};
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "script") {
      await route.continue();
      return;
    }
    intercepted++;
    await blocked;
    await route.continue();
  });
  try {
    await page.goto(`${origin}/seeds/scan`, { waitUntil: "commit" });
    const input = page.getByLabel("Label code or QR URL", { exact: true });
    await expect(input).toBeVisible();
    await expect.poll(() => intercepted).toBeGreaterThan(0);
    await expect(input).toBeDisabled();
    await expect(page.getByRole("button", { name: "Start camera", exact: true })).toBeDisabled();
    release();
    await expect(input).toBeEnabled();
    await input.fill("AMB-0001");
    await page.getByRole("button", { name: "Open label", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/assets/AMB-0001`);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
});

// Give each delayed-hydration check its own cold page/context.
test("seed queue waits for hydration before accepting actions", async ({ page }) => {
  await signIn(page, "member");
  let intercepted = 0;
  let releaseQueue = () => {};
  const queueBlocked = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "script") {
      await route.continue();
      return;
    }
    intercepted++;
    await queueBlocked;
    await route.continue();
  });
  try {
    await page.goto(`${origin}/seeds/lots/L-A11Y`, { waitUntil: "commit" });
    const add = page.getByRole("button", {
      name: "Queue all packet labels",
      exact: true,
    });
    await expect(add).toBeVisible();
    await expect.poll(() => intercepted).toBeGreaterThan(0);
    await expect(add).toBeDisabled();
    releaseQueue();
    await expect(add).toBeEnabled();
    await add.click();
    await expect(page.getByRole("link", { name: "Labels (1)", exact: true })).toBeVisible();
  } finally {
    releaseQueue();
    await page.unrouteAll({ behavior: "wait" });
  }
});
for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1280]) {
    test(`keyboard harvest, cross label queues and CSV download ${theme} ${width}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
      await signIn(page, "member");
      const workflowOrigin = await recordWorkflow(page);
      await page.goto(workflowOrigin + metadataTrialPath);
      const trialId = metadataTrialPath.split("/").at(-1);
      if (!trialId) throw new Error("Missing trial fixture");
      const [plot] = await store.db
        .select()
        .from(s.seedPlots)
        .where(eq(s.seedPlots.trialId, trialId));
      const [sowing] = await store.db
        .select()
        .from(s.seedSowings)
        .where(eq(s.seedSowings.plotId, plot.id));
      const [parentBefore] = await store.db
        .select()
        .from(s.seedPackets)
        .where(eq(s.seedPackets.id, sowing.packetId));
      const before = new Set((await store.db.select().from(s.seedHarvests)).map((row) => row.id));
      await keyboardActivate(page, "Record harvest");
      let dialog = page.getByRole("dialog", {
        name: "Record harvest",
        exact: true,
      });
      await expect(dialog.getByLabel("Amount (optional)", { exact: true })).toHaveValue("");
      expect((await audit(page)).violations).toEqual([]);
      await keyboardFocus(
        page,
        dialog.getByRole("button", { name: "Record harvest", exact: true }),
      );
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      const created = (await store.db.select().from(s.seedHarvests)).find(
        (row) => !before.has(row.id),
      );
      if (!created) throw new Error("Harvest not saved");
      expect(created.amount).toBeNull();
      const [harvestPacket] = await store.db
        .select()
        .from(s.seedPackets)
        .where(eq(s.seedPackets.id, created.packetId));
      await keyboardActivate(page, `Queue label for ${harvestPacket.code}`);
      await expect(page.getByRole("link", { name: "Labels (1)", exact: true })).toBeVisible();
      await keyboardActivate(page, `Queue label for ${harvestPacket.code}`);
      await expect(page.getByRole("link", { name: "Labels (1)", exact: true })).toBeVisible();
      const [lot] = await store.db
        .select()
        .from(s.seedLots)
        .where(eq(s.seedLots.id, created.lotId));
      await keyboardFocus(page, page.getByRole("link", { name: lot.code, exact: true }));
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("heading", { name: `Lot ${lot.code}`, exact: true }),
      ).toBeVisible();
      await keyboardActivate(page, "Record cross");
      dialog = page.getByRole("dialog", { name: "Record cross", exact: true });
      const maternal = dialog.getByLabel("Maternal parent", { exact: true });
      await keyboardFocus(page, maternal);
      await page.keyboard.press("Home");
      await expect(maternal).toHaveValue("");
      expect((await audit(page)).violations).toEqual([]);
      await keyboardFocus(page, dialog.getByRole("button", { name: "Record cross", exact: true }));
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      const offspring = page.getByRole("link", { name: /^Open L-/ });
      await expect(offspring).toBeVisible();
      await keyboardActivate(page, "Queue cross packet label");
      await expect(page.getByRole("link", { name: "Labels (2)", exact: true })).toBeVisible();
      await keyboardFocus(page, offspring);
      await page.keyboard.press("Enter");
      const genealogy = page.getByRole("region", {
        name: "Parents and children",
        exact: true,
      });
      await expect(genealogy).toContainText(/maternal: Unknown/i);
      await expect(genealogy).toContainText(/paternal: Unknown/i);
      expect((await audit(page)).violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
        false,
      );
      await page.screenshot({
        path: testInfo.outputPath(`harvest-cross-${theme}-${width}.png`),
        fullPage: true,
      });
      await keyboardFocus(page, page.getByRole("link", { name: "Labels (2)", exact: true }));
      await page.keyboard.press("Enter");
      await expect(page.getByRole("heading", { name: "Label queue", exact: true })).toBeVisible();
      await expect(page.getByText(harvestPacket.code, { exact: true })).toBeVisible();
      await expect(page.locator(".seed-packet-label svg")).toHaveCount(2);
      await expect(page.getByText(parentBefore.code, { exact: true })).toHaveCount(0);
      expect((await audit(page)).violations).toEqual([]);
      await page.goto(workflowOrigin + metadataTrialPath);
      const download = page.waitForEvent("download");
      await keyboardActivate(page, "Download trial CSV");
      const file = await download;
      expect(file.suggestedFilename()).toBe("seed-trial-facts.csv");
      const path = await file.path();
      if (!path) throw new Error("CSV missing");
      const content = await readFile(path, "utf8");
      expect(content).toContain('"record_kind","trial_code","plot_id"');
      expect(content).toContain('"harvest"');
      await expect(
        page.getByRole("status").filter({ hasText: "Trial CSV prepared." }),
      ).toContainText("Browser delivery is not confirmed");
      const [parentAfter] = await store.db
        .select()
        .from(s.seedPackets)
        .where(eq(s.seedPackets.id, sowing.packetId));
      expect(parentAfter.balance).toBe(parentBefore.balance);
    });
  }
}

test("terms acceptance waits for hydration and preserves the opaque seed return", async ({
  page,
}) => {
  await signIn(page, "member");
  await store.db.delete(s.termsAcceptances).where(eq(s.termsAcceptances.userId, "a11y-member"));
  let intercepted = 0;
  let release = () => {};
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "script") {
      await route.continue();
      return;
    }
    intercepted++;
    await blocked;
    await route.continue();
  });
  try {
    await page.goto(`${origin}/terms?redirect=%2Fl%2FS01234567`, {
      waitUntil: "commit",
    });
    const checkbox = page.getByRole("checkbox");
    const accept = page.getByRole("button", {
      name: "Accept and continue",
      exact: true,
    });
    await expect(checkbox).toBeVisible();
    await expect.poll(() => intercepted).toBeGreaterThan(0);
    await expect(checkbox).toBeDisabled();
    await expect(accept).toBeDisabled();
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeDisabled();
    expect(
      await store.db
        .select()
        .from(s.termsAcceptances)
        .where(eq(s.termsAcceptances.userId, "a11y-member")),
    ).toEqual([]);
    release();
    await expect(checkbox).toBeEnabled();
    await checkbox.check();
    await expect(checkbox).toBeChecked();
    await accept.click();
    await expect(page).toHaveURL(
      (url) => url.pathname === "/seeds/lots/L-A11Y" && url.hash.startsWith("#seed-packet-"),
    );
    expect(
      await store.db
        .select()
        .from(s.termsAcceptances)
        .where(eq(s.termsAcceptances.userId, "a11y-member")),
    ).toHaveLength(1);
  } finally {
    release();
    await page.unrouteAll({ behavior: "wait" });
  }
});

test("Seeds terms guard returns to the requested lot filter while Equipment returns to the dashboard", async ({
  page,
}) => {
  await signIn(page, "member");
  await store.db.delete(s.termsAcceptances).where(eq(s.termsAcceptances.userId, "a11y-member"));
  await page.goto(`${origin}/assets?status=available`);
  await expect(page).toHaveURL((url) => url.pathname === "/terms");
  expect(new URL(page.url()).searchParams.get("redirect") ?? "/dashboard").toBe("/dashboard");

  const target = "/seeds/lots/L-A11Y?history=stock";
  await page.goto(`${origin}${target}`);
  await expect(page).toHaveURL((url) => url.pathname === "/terms");
  expect(new URL(page.url()).searchParams.get("redirect")).toBe(target);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Accept and continue", exact: true }).click();
  await expect(page).toHaveURL(`${origin}${target}`);
  await expect(page.getByRole("heading", { name: "Lot L-A11Y", exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Show events" })).toHaveText("Stock changes");
});

test("equipment shortcuts respect text input and exclusive dialogs", async ({ page }) => {
  await signIn(page, "member");
  await page.goto(`${origin}/assets`);
  const search = page.getByRole("textbox", { name: "Search tag or serial" });
  await expect(async () => {
    await page.keyboard.press("/");
    await expect(search).toBeFocused({ timeout: 500 });
  }).toPass({ timeout: 10000 });
  await search.fill("");
  await search.pressSequentially("gd/?");
  await expect(search).toHaveValue("gd/?");
  await expect(page).toHaveURL((url) => url.pathname === "/assets");
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Search equipment" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await search.blur();
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await expect(page).toHaveURL((url) => url.pathname === "/assets");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await search.blur();
  await page.keyboard.press("g");
  await page.keyboard.press("d");
  await expect(page).toHaveURL((url) => url.pathname === "/dashboard");
});

test("the built Lab server has no ingest proxy", async ({ request }) => {
  for (const path of ["anything", "e/", "s/", "static/example.js"]) {
    for (const method of ["GET", "POST"]) {
      const url = origin + "/ingest/" + path;
      let response = await request.fetch(url, { method, maxRedirects: 0 });
      if (response.status() === 307 && path.endsWith("/")) {
        const target = new URL(response.headers().location, origin);
        expect(target.href).toBe(url.slice(0, -1));
        response = await request.fetch(target.href, { method, maxRedirects: 0 });
      }
      expect(response.status(), method + " " + path).toBe(404);
    }
  }
});

async function emulateVisitor(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", {
      value: navigator.userAgent.replace("HeadlessChrome", "Chrome"),
    });
    Object.defineProperty(navigator, "webdriver", { value: false });
    Object.defineProperty(navigator, "userAgentData", { value: undefined });
  });
}

async function routeLab(page: Page, local: string) {
  const host = hostedFixture.BETTER_AUTH_URL;
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== host) return route.abort();
    if (url.searchParams.has("replayProbe")) return route.fulfill({ body: "ok" });
    const response = await route.fetch({
      url: local + url.pathname + url.search,
      headers: await request.allHeaders(),
      maxRedirects: 0,
    });
    // Playwright does not intercept the next hop in a browser redirect chain.
    if (response.status() >= 300 && response.status() < 400) {
      const target = new URL(response.headers().location, host);
      if (![local, host].includes(target.origin)) return route.abort();
      return route.fulfill({
        status: 200,
        body: "",
        headers: { "x-local-redirect": target.pathname + target.search + target.hash },
      });
    }
    return route.fulfill({ response });
  });
  await emulateVisitor(page);
  return interceptAnalytics(page);
}

async function replayRoutes() {
  const [proposal] = await store.db
    .insert(s.proposals)
    .values({
      reference: "P-9900",
      requesterUserId: "a11y-member",
      title: "Replay proposal fixture",
      aim: "Measure",
      setting: "field",
      measure: "continuous",
      suggestionParameters: defaultKitParameters,
    })
    .returning();
  const routes = accessibilityRoutes().map(([role, paths]) => ({
    role,
    paths: new Set<string>(paths),
  }));
  const [visitor, admin, member] = routes;
  visitor.paths.add("/login/openjii");
  for (const path of [
    "/allocations",
    "/proposals",
    "/assets/AMB-0001",
    "/proposals/" + proposal.id,
    "/l/S01234567",
  ])
    member.paths.add(path);
  for (const path of [
    "/requests",
    "/requests?tab=proposals",
    "/requests?tab=approved",
    "/requests?tab=requested",
    "/requests?tab=upcoming",
    "/assets/by-device/3C%3ADC%3A75%3A00%3A00%3A01",
  ])
    admin.paths.add(path);
  const tree = await readFile(new URL("../src/routeTree.gen.ts", import.meta.url), "utf8");
  const paths = tree.split("export interface FileRoutesByFullPath {")[1].split("}")[0];
  const generated = Array.from(
    paths.matchAll(/['"]([^'"]+)['"]:/g),
    (m) => m[1].replace(/\/$/, "") || "/",
  );
  expect(generated).toContain("/proposals/$id");
  for (const path of generated) {
    if (path.startsWith("/api/") || path.endsWith(".txt")) continue;
    const template = new RegExp("^" + path.replace(/\$\w+/g, "[^/]+") + "$");
    if (routes.some((group) => [...group.paths].some((url) => template.test(url.split("?")[0]))))
      continue;
    expect(path, "Provide a real example for every dynamic page").not.toContain("$");
    admin.paths.add(path);
  }
  return routes;
}

async function openReplayControls(page: Page, path: string, role?: string) {
  const dialog = page.getByRole("dialog");
  async function open(button: string) {
    await page.getByRole("button", { name: button, exact: true }).first().click({ timeout: 3000 });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
  if (path === "/") await open("Cookie settings");
  if (role !== "admin") return;
  if (path === "/assets") {
    await page.getByRole("button", { name: /User menu/ }).click();
    await expect(page.getByRole("menu")).toContainText("Accessibility admin");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Search equipment/ }).click();
    const field = dialog.locator("input").first();
    await field.fill("Replay typed fixture");
    await expect(field).toHaveValue("Replay typed fixture");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.keyboard.press("?");
    await expect(dialog).toContainText("Keyboard shortcuts");
    await page.keyboard.press("Escape");
    await open("Columns");
    const toggle = page.locator('[data-sidebar="trigger"]');
    await toggle.click();
    await expect(page.locator('[data-collapsible="offcanvas"]')).toBeAttached();
    await page.locator('[data-sidebar="menu-button"]').first().focus();
    await expect(page.getByRole("tooltip")).toBeAttached();
    await toggle.click();
    await page.getByRole("combobox", { name: "Type", exact: true }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
  }
  if (path === "/admin/users") await open("Manage access");
  if (path === "/admin/kit-rules")
    for (const name of ["Add rule", "Edit parameters", "Add consumable"]) await open(name);
  if (path === "/requests?tab=all")
    for (const name of ["How requests work", "Request instruments"]) await open(name);
  if (path === "/seeds") for (const name of ["New genotype", "Register lot"]) await open(name);
  if (path === metadataTrialPath) await open("Download metadata");
}

test.use({
  launchOptions: {
    args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"],
  },
});
test("Lab replay masks fixture data on every generated page and accessibility route", async ({
  page,
}) => {
  test.setTimeout(540_000);
  page.setDefaultTimeout(4500);
  const lab = await startLab(analyticsToken);
  try {
    const host = hostedFixture.BETTER_AUTH_URL;
    const domain = new URL(host).hostname;
    const traffic = await routeLab(page, lab.origin);
    await markPortals(page);
    await page.addInitScript(() => {
      if (location.protocol === "https:") {
        localStorage.clear();
        sessionStorage.clear();
      }
    });
    await installRecorder(page);
    const fixtures = [
      "AMB-0001",
      "G-A11Y",
      "L-A11Y",
      "P-A11Y",
      "S01234567",
      "Accessibility genotype",
      "Metadata accessibility trial",
      "L-META",
      "P-META",
      "S38200001",
      "Example site",
      "Autumn 2026",
      "Alex Researcher (demo)",
      "Sam Field (demo)",
      "Photosynthesis field campaign",
      "Demo project",
      "Demonstration unit",
      "Demo request for the field campaign",
      "Inspect enclosure before the next deployment",
      "Calibration rig unit",
      "Replay proposal fixture",
      "Replay typed fixture",
      "ReplayPrivate",
      "replay-private-child",
      ...["admin", "member", "pending"].map((role) => "Accessibility " + role),
      ...["admin", "member", "pending", "alex", "sam"].map((role) => role + "@example.invalid"),
      ...(await store.db.select({ serial: s.assets.serialNumber }).from(s.assets)).flatMap(
        ({ serial }) => (serial ? [serial] : []),
      ),
    ];
    const redirects = new Map([
      ["/admin", "/admin/users"],
      ["/l/S01234567", "/seeds/lots/L-A11Y"],
      ["/assets/by-device/3C%3ADC%3A75%3A00%3A00%3A01", "/assets/AMB-0001"],
    ]);
    let sequence = 0;
    for (const { role, paths } of await replayRoutes()) {
      await page.goto("about:blank");
      await signIn(page, role, true, domain);
      await page
        .context()
        .addCookies([
          { name: consent, value: "1", domain: ".openjii.org", secure: true, path: "/" },
        ]);
      for (const path of paths) {
        await test.step((role ?? "visitor") + " " + path, async () => {
          await page.goto("about:blank");
          await page.context().clearCookies({ name: /^ph_/ });
          const start = traffic.bodies.length;
          let response = await page.goto(host + path);
          for (let hop = 0; hop < 4; hop++) {
            const redirect = response?.headers()["x-local-redirect"];
            if (!redirect) break;
            response = await page.goto(host + redirect);
          }
          expect(response?.headers()["x-local-redirect"]).toBeUndefined();
          const target = redirects.get(path) ?? path;
          expect(response?.status(), path).toBe(
            path === "/unlisted"
              ? 404
              : path === invalidDevice
                ? 500
                : role === "member" && path.startsWith("/admin")
                  ? 403
                  : 200,
          );
          expect(new URL(page.url()).pathname, path).toBe(new URL(target, host).pathname);
          await page.evaluate(() => document.fonts.ready);
          await page.waitForLoadState("networkidle");
          if (target === "/assets/AMB-0001")
            await expect(page.locator("body")).toContainText("AMB-0001");
          if (path === "/admin/users" && role === "admin")
            await expect(page.locator("body")).toContainText("Accessibility member");
          if (path === "/requests?tab=proposals")
            await expect(page.locator(".ph-no-capture").first()).toBeAttached();
          if (path.startsWith("/proposals/") && path !== "/proposals/new")
            await expect(page.locator("main.ph-no-capture")).toContainText(
              "Replay proposal fixture",
            );
          await openReplayControls(page, path, role);
          const marker = "replay-control-" + ++sequence;
          await page.evaluate(async (marker) => {
            const control = document.createElement("span");
            control.className = marker;
            control.textContent = "ReplayPrivate" + marker;
            document.body.append(control);
            // Lab has no toast producer yet. Exercise the portal selector with a synthetic one.
            const toast = document.createElement("div");
            toast.setAttribute("data-sonner-toast", "");
            toast.append(document.createElement("span"));
            document.body.append(toast);
            document.title = "ReplayPrivate" + marker;
            await Promise.all(
              ["/assets/ReplayPrivate", "/_serverFn/ReplayPrivate"].map((url) =>
                fetch(url + "?replayProbe=1&payload=ReplayPrivate"),
              ),
            );
            document.body.click();
          }, marker);
          await expect(page.locator("." + marker)).toHaveText("ReplayPrivate" + marker);
          await expect(page.locator("[data-sonner-toast] .replay-private-child")).toBeAttached();
          interface Snapshot {
            type: number;
            data: { plugin?: string; payload?: { requests: { name: string }[] } };
          }
          const snapshots = () =>
            traffic.bodies
              .slice(start)
              .filter((b) => b.path === "s/")
              .flatMap((b) =>
                (b.data as { properties: { $snapshot_data: Snapshot[] } }[]).flatMap(
                  (e) => e.properties.$snapshot_data,
                ),
              );
          const names = () =>
            snapshots().flatMap((e) =>
              e.type === 6 && e.data.plugin === "rrweb/network@1"
                ? (e.data.payload?.requests.map((r) => r.name) ?? [])
                : [],
            );
          await expect.poll(() => names(), { timeout: 10000 }).toContain(host + "/assets/:tag");
          expect(names()).toContain(host + "/other");
          for (const name of names()) {
            const url = new URL(name);
            expect(name).toBe(host + analyticsPage(url.pathname));
          }
          const data = snapshots();
          expect(
            data.some((e) => e.type === 2 && JSON.stringify(e.data).includes("childNodes")),
          ).toBe(true);
          const text = JSON.stringify(data);
          expect(text).toContain(marker);
          expect(
            fixtures.filter((value) => text.includes(value)),
            path,
          ).toEqual([]);
        });
      }
    }
    const recordings = JSON.stringify(
      traffic.bodies.filter((b) => b.path === "s/").map((b) => b.data),
    );
    expect(fixtures.filter((value) => recordings.includes(value))).toEqual([]);
    expect(traffic.unexpected).toEqual([]);
  } finally {
    await stopLab(lab.server);
  }
});

test("the built Lab banner remembers a decline without identifying the visitor", async ({
  page,
}) => {
  const lab = await startLab(analyticsToken);
  try {
    const host = hostedFixture.BETTER_AUTH_URL;
    const traffic = await routeLab(page, lab.origin);
    await page.goto(host + "/");
    await page.getByRole("button", { name: "Decline analytics" }).click();
    await page.waitForLoadState("networkidle");
    const events = () =>
      traffic.bodies
        .filter((b) => b.path === "e/" || b.path === "i/v0/e/")
        .flatMap((b) => (b.data as { batch: unknown[] }).batch);
    const beforeReload = events().length;
    await page.reload({ waitUntil: "networkidle" });
    await expect.poll(() => events().length).toBeGreaterThan(beforeReload);
    for (const event of events())
      expect(event).toMatchObject({
        properties: { service: "lab", distinct_id: "$posthog_cookieless", $cookieless_mode: true },
      });
    expect(traffic.requests).not.toContain("s/");
    expect(traffic.unexpected).toEqual([]);
    const state = await page.evaluate(() => ({
      cookies: document.cookie
        .split("; ")
        .filter((c) => /^(openjii_analytics|ph_|__ph_|equipment_analytics)/.test(c))
        .sort(),
      storage: [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) =>
        /^(openjii_analytics|ph_|__ph_|_postHog)/.test(k),
      ),
    }));
    expect(state).toEqual({
      cookies: [consent + "=0", expect.stringMatching(/^openjii_analytics_consent_out_at=\d+$/)],
      storage: [],
    });
  } finally {
    await stopLab(lab.server);
  }
});
