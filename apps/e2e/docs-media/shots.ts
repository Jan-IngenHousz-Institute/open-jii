import type { CDPSession, Locator, Page } from "@playwright/test";
import { realpath, stat } from "node:fs/promises";
import postgres from "postgres";

import { openAmbitChart } from "../ambit-over-time-fixtures.ts";
import { databaseUrl, dismissCookieBanner } from "../helpers.ts";
import { appName, authorization, withOAuthApp } from "../oauth-fixtures.ts";
import { openPrivateTimedChart, seedPrivateTimedReadings } from "../private-timed-list-fixtures.ts";
import { openTimedListChart, openTimedListDashboard } from "../timed-list-fixtures.ts";
import type { FrameName } from "./frames.ts";
import { enterPulseExample, pulseExample } from "./multispeq.ts";
import { choose, chooseOrderedBy, configureGap, openSyntheticChart } from "./ordered-aggregates.ts";
import {
  connectExampleOrcid,
  disconnectExampleOrcid,
  experimentId,
  organizationId,
  protocolWorkbookId,
  workbookId,
} from "./seed-entities.ts";

export interface Shot {
  /** Output basename under the staging directory. */
  readonly slug: string;
  /** Destination under apps/docs/public, so review can diff against what ships. */
  readonly publish: string;
  readonly frame: FrameName;
  /** Locale-less platform path, or a resolver for routes that need a seeded id. */
  readonly route: string | (() => Promise<string>);
  /** Drives the page to the documented state. Runs before a clip's timeline starts. */
  readonly prepare?: (page: Page) => Promise<void>;
  /** The flow a recording captures. Its presence is what makes a shot a video. */
  readonly perform?: (page: Page) => Promise<void>;
  /** Seconds held after `perform`, so a clip does not end mid-motion. */
  readonly tailSeconds?: number;
  /** Registers a virtual WebAuthn authenticator before the page loads. */
  readonly webauthn?: boolean;
  /** Capture without a session. Default is the seeded development session. */
  readonly anonymous?: boolean;
  /** Authenticated identity to capture as. Defaults to the seeded account. */
  readonly session?: "seed" | "newcomer";
  /**
   * PostHog flags pinned on in the browser for this shot. The client SDK runs
   * cookieless until consent settles and reports no flags in that state, so a
   * flag-gated surface would otherwise never render; the backend still evaluates
   * the real flag for the seeded identity.
   */
  readonly featureFlags?: readonly string[];
  /** Undoes what `prepare` added to the database, after the capture or a failure. */
  readonly cleanup?: () => Promise<void>;
  /** Why this asset exists, carried into apps/docs/media/web/manifest.json. */
  readonly scope: string;
}

const settle = (page: Page, ms = 900) => page.waitForTimeout(ms);

async function sortNameAscending(page: Page): Promise<void> {
  await page.locator('button[aria-label="Name: unsorted"]').click();
  await page.locator('th[aria-sort="ascending"]').first().waitFor();
}

async function sortTypeAscending(page: Page): Promise<void> {
  await page.locator('button[aria-label="Type: unsorted"]').click();
  await page.locator('th[aria-sort="ascending"]').first().waitFor();
}

/** Clicks a control by accessible name whether it renders as a link or a button. */
async function activate(page: Page, name: RegExp): Promise<void> {
  await page.getByRole("button", { name }).or(page.getByRole("link", { name })).first().click();
  await settle(page, 1200);
}

/** Types at a human cadence so a recording reads as use rather than as a fill. */
async function typeInto(target: Locator, text: string): Promise<void> {
  await target.click();
  await target.fill("");
  await target.pressSequentially(text, { delay: 55 });
}

export const SEED_WORKBOOK = "[Seed] Wheat Phenotyping Workbook";
export const ORG_OWNED_WORKBOOK = "Chamber QC Scratchpad";

async function clearPasskeys(page: Page): Promise<void> {
  const empty = page.getByText("You have no passkeys yet.", { exact: true });
  const remove = page.getByRole("button", { name: /^Delete / });
  const dialog = page.getByRole("alertdialog", { name: "Delete passkey?" });
  const timeout = 10_000;
  await empty.or(remove.first()).waitFor({ timeout });
  for (let remaining = await remove.count(); remaining > 0; remaining--) {
    await remove.first().click({ timeout });
    await dialog.getByRole("button", { name: "Delete", exact: true }).click({ timeout });
    await dialog.waitFor({ state: "detached", timeout });
    await remove.nth(remaining - 1).waitFor({ state: "detached", timeout });
  }
  await empty.waitFor({ timeout });
}

async function removeExistingApiKeys(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const remove = page.getByRole("button", { name: /^(delete|remove|revoke)/i }).first();
    if (!(await remove.isVisible().catch(() => false))) return;
    await remove.click();
    await settle(page, 700);
    const confirm = page.getByRole("button", { name: /^(delete|remove|revoke|confirm)/i }).last();
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await settle(page, 1400);
  }
}

/** Closes any open toast through its own control. */
async function dismissToasts(page: Page): Promise<void> {
  const toasts = page.locator("ol[class*='z-[100]'] li");
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if ((await toasts.count()) === 0) return;
    const close = toasts.first().getByRole("button").last();
    if (!(await close.isVisible().catch(() => false))) return;
    await close.click().catch(() => undefined);
    await settle(page, 600);
  }
}

/** A stale capture of the one-time API-key dialog would leak a working key. */
async function assertNoSecretVisible(page: Page): Promise<void> {
  const body = (await page.locator("body").innerText()).toLowerCase();
  for (const marker of ["copy this key now", "will not be shown again", "ojii_", "sk_"]) {
    if (body.includes(marker)) {
      throw new Error(`Refusing to capture: a one-time secret is still on screen (${marker})`);
    }
  }
}

async function registerAndNamePasskey(page: Page): Promise<void> {
  await activate(page, /^create passkey$/i);
  await page.getByRole("button", { name: /^rename /i }).click();
  const dialog = page.getByRole("dialog", { name: "Rename passkey" });
  await settle(page);
  await typeInto(dialog.getByRole("textbox", { name: "Passkey name" }), "Field laptop");
  await settle(page);
  await dialog.getByRole("button", { name: "Rename", exact: true }).click();
  await page.getByRole("button", { name: "Rename Field laptop" }).waitFor();
  await settle(page);
}

async function showConnectedApps(page: Page, confirm = false): Promise<void> {
  const account = page.url();
  const callback = new URL("/oauth-fixture-callback", account).href;
  await page.route(`${callback}**`, (route) => route.fulfill({ body: "App callback" }));

  await withOAuthApp(callback, async (clientId) => {
    const request = authorization(
      clientId,
      callback,
      "openid offline_access openjii:read openjii:write openjii:api:read openjii:api:write",
    );
    await page.goto(request.url);
    await page.getByRole("heading", { name: `Connect ${appName}` }).waitFor();
    await page.getByRole("checkbox", { name: /Allow API reads/ }).check();
    await page.getByRole("checkbox", { name: /Allow API changes/ }).check();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await page.waitForURL(`${callback}?**`);

    const sql = postgres(databaseUrl, { max: 1 });
    try {
      await sql`insert into agent_writes
        (user_id,client_id,client_name,operation,outcome,request_id)
        select user_id,client_id,${appName},'workbooks.updateWorkbook','succeeded',gen_random_uuid()
        from oauth_consents where client_id=${clientId}`;
      await page.goto(account);
      await page.getByRole("tab", { name: "Security" }).click();
      const button = page.getByRole("button", {
        name: /Disconnect .*Research Notebook.*connected on/,
      });
      await button.scrollIntoViewIfNeeded();
      await page.getByText("Recent changes", { exact: true }).click();
      const operation = page.getByText("workbooks.updateWorkbook", { exact: true });
      await operation.waitFor();
      await operation.evaluate((element) => element.scrollIntoView({ block: "center" }));
      if (confirm) {
        await dismissCookieBanner(page);
        await button.click();
        await page.getByRole("alertdialog", { name: "Disconnect app?" }).waitFor();
      }
      await assertNoSecretVisible(page);
    } finally {
      await sql`delete from agent_writes where client_id=${clientId}`;
      await sql.end({ timeout: 1 });
    }
  });
}

const privacyCaptureEmail = process.env.E2E_PRIVACY_CAPTURE_EMAIL;
const privacyExperimentName =
  process.env.E2E_PRIVACY_CAPTURE_EXPERIMENT ?? "Access Showcase Experiment";
const privacyOrganizationName =
  process.env.E2E_PRIVACY_CAPTURE_ORGANIZATION ?? "Access Showcase Lab";

const privacyShots: readonly Shot[] = privacyCaptureEmail
  ? [
      {
        slug: "experiment-registered-invite",
        publish: "img/guide/web/experiment-registered-invite.webp",
        frame: "desktop",
        route: async () =>
          `/platform/experiments/${await experimentId(privacyExperimentName)}/collaborators`,
        async prepare(page) {
          await page.getByRole("button", { name: "Invite", exact: true }).click();
          await page.getByRole("dialog").getByRole("textbox").first().fill(privacyCaptureEmail);
          await page.getByText("Matches the email you entered", { exact: true }).waitFor();
          await settle(page, 1200);
        },
        scope: "Exact-address search offers a registered person whose email is hidden",
      },
      {
        slug: "organization-registered-invite",
        publish: "img/guide/web/organization-registered-invite.webp",
        frame: "desktop",
        route: async () =>
          `/platform/organizations/${await organizationId(privacyOrganizationName)}/members`,
        async prepare(page) {
          await page.getByRole("button", { name: "Invite", exact: true }).click();
          await page.getByRole("dialog").getByRole("textbox").first().fill(privacyCaptureEmail);
          await page.getByText("Matches the email you entered", { exact: true }).waitFor();
          await settle(page);
        },
        scope: "An exact address makes one registered organization invitee selectable",
      },
      {
        slug: "experiment-hidden-invitations",
        publish: "img/guide/web/experiment-hidden-invitations.webp",
        frame: "desktop",
        route: async () =>
          `/platform/experiments/${await experimentId(privacyExperimentName)}/collaborators`,
        async prepare(page) {
          await page.getByRole("tab", { name: /Invited/ }).click();
          await page.getByText("Address hidden", { exact: true }).first().waitFor();
          await settle(page);
        },
        scope: "Hidden experiment invitations carry safe inviter, date and reference",
      },
    ]
  : [];

const timedListShots: readonly Shot[] = process.env.E2E_STORE_URL
  ? [
      ...(["line", "scatter"] as const).map(
        (type): Shot => ({
          slug: `timed-list-${type}`,
          publish: `img/guide/web/timed-list-${type}.webp`,
          frame: "desktop",
          route: "/platform",
          async prepare(page) {
            await openTimedListChart(page, type, { filtered: true });
            await page
              .getByRole("tabpanel", { name: "Data", exact: true })
              .locator("..")
              .evaluate((container) => {
                const heading = [...container.querySelectorAll("h3")].find(
                  (item) => item.textContent === "Y axis",
                );
                if (heading)
                  container.scrollTop +=
                    heading.getBoundingClientRect().top - container.getBoundingClientRect().top;
              });
            await page
              .getByText(
                "Each reading uses its own time (t) and value (v). The chart never adds t to the row time. Filters select rows before readings are expanded.",
              )
              .first()
              .waitFor();
            await assertNoSecretVisible(page);
          },
          scope: `${type} chart with independent timed list points, a scalar baseline and matched second-table readings from the real local ClickHouse store`,
        }),
      ),
      {
        slug: "timed-list-dashboard",
        publish: "img/guide/web/timed-list-dashboard.webp",
        frame: "desktop",
        route: "/platform",
        async prepare(page) {
          await openTimedListDashboard(page);
          await assertNoSecretVisible(page);
        },
        scope:
          "A dashboard cohort filter selects parent rows before independent list expansion in the real local stack",
      },
      {
        slug: "readings-newest-window",
        publish: "img/guide/web/readings-newest-window.webp",
        frame: "desktop",
        route: "/platform",
        async prepare(page) {
          await openAmbitChart(page, "line", { second: "phi2", threeDays: true });
          await page.getByText(/newest 100,000 of 237,816 rows/).waitFor({ timeout: 60_000 });
          await page.locator(".js-plotly-plot").first().waitFor();
          await assertNoSecretVisible(page);
        },
        scope: "The newest readings and yields share a UTC window across three days of sensor data",
      },
      {
        slug: "timed-list-truncation",
        publish: "img/guide/web/timed-list-truncation.webp",
        frame: "desktop",
        route: "/platform",
        async prepare(page) {
          await openTimedListChart(page, "line", { cap: true });
          await page.getByText(/100,000.*100,001/).scrollIntoViewIfNeeded();
          await assertNoSecretVisible(page);
        },
        scope:
          "A single parent row expands to 100001 readings and the chart reports the 100000 point read cap",
      },
    ]
  : [];

const privateTimedListShots: readonly Shot[] = process.env.E2E_PRIVATE_TIMED_READINGS
  ? (
      [
        { type: "line", burst: false },
        { type: "scatter", burst: false },
        { type: "line", burst: true },
      ] as const
    ).map(
      ({ type, burst }): Shot => ({
        slug: `timed-list-ambit-${burst ? "burst" : type}`,
        publish: `img/guide/web/timed-list-ambit-${burst ? "burst" : type}.webp`,
        frame: "desktop",
        route: "/platform",
        async prepare(page) {
          const staging = process.env.OPENJII_CAPTURE_STAGING_DIR;
          if (
            !staging ||
            !(await realpath(staging)).startsWith(`${await realpath("/tmp")}/`) ||
            ((await stat(staging)).mode & 0o777) !== 0o700
          )
            throw new Error(
              "Private sample captures require owner-only temporary staging outside Git",
            );
          const { readings } = await seedPrivateTimedReadings();
          const longest = Math.max(...readings.map((trace) => trace.length));
          await openPrivateTimedChart(
            page,
            type,
            burst ? readings.findIndex((trace) => trace.length === longest) + 1 : undefined,
          );
          await assertNoSecretVisible(page);
        },
        scope:
          "Authorized AMBIT sample rendered by the local app with relative times and identifying metadata removed",
      }),
    )
  : [];

export const SHOTS: readonly Shot[] = [
  ...privateTimedListShots,
  ...timedListShots,
  ...privacyShots,
  {
    slug: "ordered-aggregates-gap",
    publish: "img/guide/web/ordered-aggregates-gap.webp",
    frame: "desktop",
    route: "/platform",
    async prepare(page) {
      await openSyntheticChart(page);
      await configureGap(page);
    },
    scope: "Change from previous of report timestamps per synthetic sensor, measured in seconds",
  },
  {
    slug: "ordered-aggregates-row-number",
    publish: "img/guide/web/ordered-aggregates-row-number.webp",
    frame: "desktop",
    route: "/platform",
    async prepare(page) {
      await openSyntheticChart(page);
      await choose(page, "Aggregate", "Row number");
      await choose(page, "Per", "sensor");
      await chooseOrderedBy(page, "timestamp");
    },
    scope: "Row number ordered by report time per synthetic sensor",
  },
  // ------------------------------------------- tier 1: shell, overviews, access
  {
    slug: "dashboard",
    publish: "img/guide/web/dashboard.webp",
    frame: "desktop",
    route: "/platform",
    scope:
      "Authenticated dashboard: welcome card, experiments selected from real visits or related work, compact contextual header",
  },
  {
    slug: "dashboard-first-work",
    publish: "img/guide/web/dashboard-first-work.webp",
    frame: "desktop",
    route: "/platform",
    session: "newcomer",
    scope: "Dashboard with no accessible related experiments and the three first-work cards",
  },
  {
    slug: "experiments-list",
    publish: "img/guide/web/experiments-list.webp",
    frame: "desktop",
    route: "/platform/experiments?status=active&visibility=public",
    prepare: sortNameAscending,
    scope:
      "Experiments overview with the Name column sorted ascending and the Status is Active and Visibility is Public filter chips",
  },
  {
    slug: "create-experiment-entry",
    publish: "img/guide/web/create-experiment-entry.webp",
    frame: "desktop",
    route: "/platform/experiments",
    scope: "Experiments overview with the Create Experiment action in the contextual header",
  },
  {
    slug: "organizations-list",
    publish: "img/guide/web/organizations-list.webp",
    frame: "desktop",
    route: "/platform/organizations",
    prepare: sortTypeAscending,
    scope: "Organizations overview with the Type column sorted ascending",
  },
  {
    slug: "workbooks-list",
    publish: "img/guide/web/workbooks-list.webp",
    frame: "desktop",
    route: "/platform/workbooks",
    prepare: sortNameAscending,
    scope: "Workbooks overview with the Name column sorted ascending",
  },
  {
    slug: "protocols-list",
    publish: "img/guide/web/protocols-list.webp",
    frame: "desktop",
    route: "/platform/protocols",
    prepare: sortNameAscending,
    scope: "Protocols overview with the Name column sorted ascending",
  },
  {
    slug: "multispeq-schedule",
    publish: "img/guide/web/multispeq-schedule.webp",
    frame: "desktop",
    route: "/platform/protocols/new",
    prepare: async (page) => {
      await enterPulseExample(page);
      await page.getByText("Draft checks passed", { exact: true }).waitFor();
    },
    scope: "A MultispeQ protocol with alternating pulse intervals and three scheduled waits",
  },
  {
    slug: "multispeq-interval-typo",
    publish: "img/guide/web/multispeq-interval-typo.webp",
    frame: "desktop",
    route: "/platform/protocols/new",
    prepare: async (page) => {
      await enterPulseExample(page, pulseExample.replace("pulse_distance", "pulse_distnace"));
      await page.getByRole("button", { name: /Review suggestion/ }).click();
      await page.getByRole("button", { name: "Apply change" }).waitFor();
    },
    scope: "A misspelled pulse interval in a MultispeQ draft",
  },
  {
    slug: "macros-list",
    publish: "img/guide/web/macros-list.webp",
    frame: "desktop",
    route: "/platform/macros",
    prepare: sortNameAscending,
    scope: "Macros overview with the Name column sorted ascending",
  },
  {
    slug: "report-issue",
    publish: "img/guide/web/report-issue.webp",
    frame: "desktop",
    route: "/platform",
    scope: "Report bug action in the dashboard welcome card",
  },
  {
    slug: "create-experiment-details",
    publish: "img/guide/web/create-experiment-details.webp",
    frame: "desktop",
    route: "/platform/experiments/new",
    scope: "Details step of the four-step create-experiment wizard",
  },
  {
    slug: "organization-create-visibility",
    publish: "img/guide/web/organization-create-visibility.webp",
    frame: "desktop",
    route: "/platform/organizations",
    async prepare(page) {
      await activate(page, /create organization/i);
      await page.getByLabel(/^name/i).fill("Vallei Field Station");
      await activate(page, /^next$/i);
    },
    scope: "Create-organization wizard, Profile and visibility step, Private selected",
  },
  {
    slug: "organization-members",
    publish: "img/guide/web/organization-members.webp",
    frame: "desktop",
    route: async () => `/platform/organizations/${await organizationId("Canopy Lab")}/members`,
    scope: "Organization Members screen: Members/Invited/Requests segments and the role roster",
  },
  {
    slug: "organization-team",
    publish: "img/guide/web/organization-team.webp",
    frame: "desktop",
    route: async () => `/platform/organizations/${await organizationId("Canopy Lab")}/teams`,
    async prepare(page) {
      await page
        .getByRole("link", { name: /field operations/i })
        .first()
        .click();
      await page.waitForLoadState("networkidle");
      await settle(page, 1500);
    },
    scope: "A team page with its members above what the team can reach",
  },
  {
    slug: "organization-ror-link",
    publish: "img/guide/web/organization-ror-link.webp",
    frame: "desktop",
    route: async () => `/platform/organizations/${await organizationId("Canopy Lab")}/settings`,
    async prepare(page) {
      const search = page.getByRole("textbox", { name: /search ror by name/i });
      const remove = page.getByRole("button", { name: /^remove link$/i });
      await search.or(remove).first().waitFor();
      // A rerun starts from an unlinked organization, so the link is always made through the app.
      if (await remove.isVisible()) {
        await remove.click();
        await search.waitFor();
      }
      await typeInto(search, "wagen");
      await page.getByRole("button", { name: /wageningen university & research/i }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: /^link only$/i })
        .click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      // Reloaded so the success toast is gone and the frame shows the saved state.
      await page.reload({ waitUntil: "networkidle" });
      await page.getByText("Wageningen University & Research", { exact: true }).waitFor();
      await settle(page, 1200);
    },
    scope:
      "Organization Settings tab with the Research Organization Registry card linked to Wageningen University & Research and the ROR chip in the header",
  },
  {
    slug: "collaborators",
    publish: "img/guide/web/collaborators.webp",
    frame: "desktop",
    route: async () =>
      `/platform/experiments/${await experimentId("Access Showcase Experiment")}/collaborators`,
    scope: "Collaborators tab showing every row kind the access model can produce",
  },
  {
    slug: "join-code-card",
    publish: "img/guide/web/join-code-card.webp",
    frame: "desktop",
    // The button renders only for a public, non-archived experiment the capturing
    // user can share, which the Access Showcase experiment is not.
    route: async () =>
      `/platform/experiments/${await experimentId(
        "[Seed] Field Trial 2025 — Corn Photosynthesis",
      )}/collaborators`,
    async prepare(page) {
      // The code and its actions live in a dialog now; the trigger sits beside Invite.
      await page.getByRole("button", { name: /^Join code/ }).click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ timeout: 15_000 });

      const code = dialog.getByText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
      // "Create join code" with no code yet, "Create a new code" once the seeded one
      // has expired. The expired state renders its code inside a sentence, so only
      // these two labels distinguish "needs creating" from "already active".
      const create = dialog.getByRole("button", { name: /^Create (join code|a new code)$/ });

      // The dialog fetches before it can show any of its states, so deciding
      // immediately races the request and reads an empty dialog as an active one.
      await code.or(create).first().waitFor({ state: "visible", timeout: 15_000 });

      if (await create.isVisible().catch(() => false)) {
        await create.click();
        await settle(page, 2500);
      }
      await code.waitFor({ timeout: 15_000 });
      await dismissToasts(page);
      await settle(page, 1200);
    },
    scope:
      "Join code dialog in its active state: code, QR, expiry, redemption counter and the workbook note",
  },
  {
    slug: "experiment-devices",
    publish: "img/guide/web/experiment-devices.webp",
    frame: "desktop",
    // Local registry devices bound to a seeded experiment. The lakehouse is not
    // reachable locally, so the tiles read what the registry alone can say.
    route: async () =>
      `/platform/experiments/${await experimentId("[Seed] Soil Health Monitoring — Midwest")}/devices`,
    async prepare(page) {
      await page.getByPlaceholder(/search devices/i).waitFor({ timeout: 60_000 });
      await page.getByRole("button", { name: /^Filter/ }).waitFor();
      await settle(page, 1500);
    },
    scope:
      "Experiment Devices tab with its tiles, searchable and filterable device list and selected device detail",
  },
  {
    slug: "devices-list",
    publish: "img/guide/web/devices-list.webp",
    frame: "desktop",
    route: "/platform/devices",
    async prepare(page) {
      await page.getByPlaceholder("Search by name or serial number").waitFor({ timeout: 60_000 });
      await page.getByRole("button", { name: /^Filter/ }).click();
      await page.getByRole("option", { name: /^Status/ }).click();
      await page.getByRole("option", { name: /^Onboarded/ }).waitFor();
      await settle(page, 1200);
    },
    scope:
      "Device list with search, the Filter menu open on Status with per-status counts, sortable headers and pager",
  },
  {
    slug: "workbook-design",
    publish: "img/guide/web/workbook-design.webp",
    frame: "desktop",
    route: async () =>
      `/platform/experiments/${await experimentId("[Seed] Winter Wheat Phenotyping")}/design`,
    scope: "Experiment Design tab with its linked workbook and field-flow cells",
  },
  {
    slug: "sidebar-peek",
    publish: "img/chrome-refresh/sidebar-peek.webp",
    frame: "desktop",
    route: "/platform",
    async prepare(page) {
      await activate(page, /toggle sidebar|collapse sidebar/i);
      // The strip peeks on mouseenter, so the pointer must arrive from outside
      // it; the default (0, 0) already sits inside. The resize rail covers the
      // strip past x=1, which leaves x=0 as the only reachable target.
      await page.mouse.move(900, 600);
      await page.mouse.move(0, 600, { steps: 8 });
      await settle(page, 1200);
    },
    scope: "Collapsed sidebar peeking open on hover",
  },
  {
    slug: "command-palette",
    publish: "img/chrome-refresh/command-palette.webp",
    frame: "desktop",
    route: "/platform",
    async prepare(page) {
      await page.keyboard.press("ControlOrMeta+k");
      await settle(page, 1200);
    },
    scope: "Command palette open over the dashboard",
  },
  {
    slug: "cheatsheet",
    publish: "img/chrome-refresh/cheatsheet.webp",
    frame: "desktop",
    route: "/platform",
    async prepare(page) {
      await page.keyboard.press("Shift+Slash");
      await settle(page, 1200);
    },
    scope: "Keyboard shortcut cheatsheet",
  },
  {
    slug: "notifications-bell",
    publish: "img/chrome-refresh/notifications-bell.webp",
    frame: "desktop",
    route: "/platform",
    async prepare(page) {
      // The bell's accessible name carries the unread count, so the match cannot
      // be anchored at the end: seeded notifications are what make it worth a shot.
      await activate(page, /^notifications\b/i);
    },
    scope: "Notification bell opened from the sidebar",
  },
  {
    slug: "notifications-page",
    publish: "img/chrome-refresh/notifications-page.webp",
    frame: "desktop",
    route: "/platform/notifications",
    async prepare(page) {
      // The day headings are the point of the shot, so the first one standing in
      // for the list having loaded is what the frame waits on.
      await page.locator("section[aria-labelledby^='notifications-'] h2").first().waitFor();
      await settle(page, 600);
    },
    scope: "Notifications page with day groups, read-state tabs and the category filter",
  },
  {
    slug: "login-signup",
    publish: "img/guide/web/login-signup.webp",
    frame: "desktop",
    route: "/login",
    anonymous: true,
    // A request that fails locally can leave a destructive "Error" toast, sometimes
    // after load. Close it the way a reader would rather than hide it with CSS.
    async prepare(page) {
      await settle(page, 2500);
      await dismissToasts(page);
      await settle(page, 1200);
      await dismissToasts(page);
    },
    scope: "Log in or sign up screen with email, GitHub, ORCID and passkey sign-in",
  },
  {
    slug: "app-consent",
    publish: "img/guide/web/app-consent.webp",
    frame: "desktop",
    route: "/oauth/consent",
    async prepare(page) {
      const callback = "https://notebook.example/callback";
      await withOAuthApp(callback, async (clientId) => {
        const request = authorization(
          clientId,
          callback,
          "openid profile offline_access openjii:read openjii:write openjii:api:read openjii:api:write",
        );
        await page.goto(request.url, { waitUntil: "networkidle" });
        await page.getByRole("heading", { name: `Connect ${appName}` }).waitFor();
        await page.getByText("openJII account: seed@openjii.local", { exact: true }).waitFor();
        await page.getByRole("button", { name: "Approve", exact: true }).waitFor();
        const reads = page.getByRole("checkbox", { name: /Allow API reads/ });
        const changes = page.getByRole("checkbox", { name: /Allow API changes/ });
        if ((await reads.isChecked()) || (await changes.isChecked()) || (await changes.isEnabled()))
          throw new Error("API permissions must start unchecked with changes disabled");
        await assertNoSecretVisible(page);
      });
    },
    scope: "App connection with the signed-in account and optional write permission",
  },

  // --------------------------------------- tier 2: transfers, blockers, embargo
  {
    slug: "visibility-embargo",
    publish: "img/guide/web/visibility-embargo.webp",
    frame: "desktop",
    route: "/platform/experiments/new",
    async prepare(page) {
      await page.getByLabel(/^name/i).fill("Vallei Drought Gradient 2027");
      await activate(page, /^next$/i);
      await page.getByRole("combobox").first().click();
      await settle(page, 600);
      await page
        .getByRole("option", { name: /private/i })
        .first()
        .click();
      await settle(page, 1400);
    },
    scope: "Collaborators and Visibility step with Private selected and its embargo end date",
  },
  {
    slug: "resource-transfer",
    publish: "img/guide/web/resource-transfer.webp",
    frame: "desktop",
    // An organization-owned resource, so the destination list carries the
    // separately grouped Personal workspace option the page describes.
    route: async () => `/platform/workbooks/${await workbookId(ORG_OWNED_WORKBOOK)}`,
    async prepare(page) {
      await activate(page, /^transfer$/i);
      await page.getByRole("combobox").first().click();
      await settle(page, 1200);
    },
    scope: "Transfer dialog with its destination list open, including Personal workspace",
  },
  {
    slug: "project-transfer",
    publish: "img/guide/web/project-transfer.webp",
    frame: "desktop",
    route: "/platform/transfer-request",
    async prepare(page) {
      await page
        .getByText(/photosynq project id/i)
        .first()
        .scrollIntoViewIfNeeded();
      await settle(page, 900);
    },
    scope: "The blank Request Project Transfer form",
  },
  {
    slug: "project-transfer-history",
    publish: "img/guide/web/project-transfer-history.webp",
    frame: "desktop",
    route: "/platform/transfer-request/history",
    scope: "Previous Requests tab before any project transfer has been submitted",
  },
  {
    slug: "delete-account-blockers",
    publish: "img/guide/web/delete-account-blockers.webp",
    frame: "desktop",
    route: "/platform/account",
    async prepare(page) {
      await activate(page, /^delete account$/i);
      await settle(page, 1400);
    },
    scope: "Delete Account dialog blocked by sole organization ownership, action disabled",
  },
  {
    slug: "account-profile",
    publish: "img/guide/web/account-profile.webp",
    frame: "desktop",
    route: "/platform/account",
    async prepare(page) {
      // Profile Information and Member of fill the frame; the header would cover a card at the top edge.
      await page
        .getByText(/^profile information$/i)
        .first()
        .evaluate((heading) => {
          heading.scrollIntoView({ block: "start" });
          window.scrollBy(0, -112);
        });
      await settle(page, 900);
    },
    scope:
      "Account → General with Profile Information filled in and Member of listing the public organizations, one shown on the profile",
  },
  {
    slug: "account-affiliation-ror",
    publish: "img/guide/web/account-affiliation-ror.webp",
    frame: "desktop",
    route: "/platform/account",
    async prepare(page) {
      // Both mount late, and a click on either afterwards would take focus and close the editor.
      for (const name of ["Reject all", "Not now"]) {
        const button = page.getByRole("button", { name });
        await button
          .waitFor({ timeout: 5000 })
          .then(() => button.click())
          .catch(() => undefined);
      }
      // Profile Information near the top leaves the list room to open below the box, and the
      // frame ends above the newsletter card, which fails locally.
      await page
        .getByText(/^profile information$/i)
        .first()
        .evaluate((heading) => {
          heading.scrollIntoView({ block: "start" });
          window.scrollBy(0, -200);
        });
      await page.getByRole("button", { name: /^affiliation:/i }).click();
      // Typed and never saved, so a rerun opens on the same affiliation.
      await typeInto(page.getByRole("textbox", { name: /^affiliation$/i }), "wagen");
      // The suggestions are read live from ROR.
      await page
        .getByRole("button", { name: /wageningen university & research/i })
        .waitFor({ timeout: 20_000 });
      // Off the rows, which would show a hover shade under the pointer.
      await page
        .getByText(/^profile information$/i)
        .first()
        .hover();
      await settle(page, 1200);
    },
    scope:
      "Account → General with the affiliation editor open on a typed name: ROR's suggestions with their city and country, and the row that keeps the text as typed",
  },
  {
    slug: "account-orcid-import",
    publish: "img/guide/web/account-orcid-import.webp",
    frame: "desktop",
    // The seed account has no ORCID; the iD is connected before the page loads and removed after.
    route: async () => {
      await connectExampleOrcid();
      return "/platform/account";
    },
    async prepare(page) {
      // The banner mounts late, and once the dialog is open its buttons are out of reach.
      const reject = page.getByRole("button", { name: "Reject all" });
      await reject
        .waitFor({ timeout: 5000 })
        .then(() => reject.click())
        .catch(() => undefined);
      await page.getByRole("button", { name: /^import from orcid$/i }).click();
      const dialog = page.getByRole("dialog");
      // The dialog reads the public record live, so give ORCID longer than a local request.
      await dialog.getByRole("table").waitFor({ timeout: 20_000 });
      // The click leaves the pointer over a row, which would show its hover shade.
      await dialog.getByRole("heading").hover();
      await settle(page, 1200);
    },
    cleanup: disconnectExampleOrcid,
    scope:
      "The Import from ORCID dialog over Account → General, ready, with ORCID's fictional example record beside the seed account's empty profile",
  },

  // ----------------------------------------------- tier 3: the workbook editor
  {
    slug: "ux-sidebar",
    publish: "img/workbooks/ux-sidebar.webp",
    frame: "desktop",
    route: async () => `/platform/workbooks/${await workbookId(SEED_WORKBOOK)}`,
    scope: "Workbook editor with the block outline beside the cell list",
  },
  {
    slug: "protocol-picker",
    publish: "img/guide/web/protocol-picker.webp",
    frame: "desktop",
    route: async () => `/platform/workbooks/${await protocolWorkbookId()}`,
    async prepare(page) {
      await page
        .getByRole("button", { name: /^protocol$/i })
        .last()
        .click();
      await settle(page, 1800);
      const search = page.getByPlaceholder(/search/i).last();
      if (await search.isVisible().catch(() => false)) await typeInto(search, "chloro");
      await settle(page, 1400);
    },
    scope: "The searchable protocol picker filtered by name, with creators and sensor families",
  },
  {
    slug: "ux-question",
    publish: "img/workbooks/ux-question.webp",
    frame: "desktop",
    route: async () => `/platform/workbooks/${await protocolWorkbookId()}`,
    async prepare(page) {
      await page
        .getByRole("button", { name: /^question$/i })
        .last()
        .click();
      await settle(page, 1800);
    },
    scope: "A question cell being authored in the workbook editor",
  },
  {
    slug: "ux-rename",
    publish: "img/workbooks/ux-rename.webp",
    frame: "desktop",
    route: async () => `/platform/workbooks/${await workbookId(SEED_WORKBOOK)}`,
    async prepare(page) {
      await page
        .getByRole("button", { name: /^rename$/i })
        .first()
        .click();
      await settle(page, 1400);
    },
    scope: "Renaming a workbook cell so downstream ctx references stay readable",
  },
  {
    slug: "workbook-ux-improvements",
    publish: "img/workbooks/workbook-ux-improvements.webm",
    frame: "desktop",
    route: async () => `/platform/workbooks/${await workbookId(SEED_WORKBOOK)}`,
    async perform(page) {
      await page
        .getByRole("button", { name: /^rename$/i })
        .first()
        .click();
      await settle(page, 1600);
      await page.keyboard.press("Escape");
      await settle(page, 1000);
      await page
        .getByRole("button", { name: /^question$/i })
        .last()
        .click();
      await settle(page, 2200);
      await page.mouse.wheel(0, 450);
      await settle(page, 1800);
    },
    tailSeconds: 2,
    scope: "Cell rename, adding a question cell, and the block outline tracking both",
  },

  // ------------------------------------------------- tier 4: account security
  {
    slug: "notification-settings",
    publish: "img/guide/web/account-security/notification-settings.webp",
    frame: "desktop",
    route: "/platform/account/notifications",
    async prepare(page) {
      // The switches render from the resolved preferences, not from the registry
      // defaults, so a frame taken before that read lands shows an empty card.
      await page.getByRole("switch").last().waitFor();
      await settle(page, 900);
    },
    scope: "Notifications tab in account settings: one email switch per category",
  },
  {
    slug: "passkeys-table",
    publish: "img/guide/web/account-security/passkeys-table.webp",
    frame: "desktop",
    route: "/platform/account/security",
    webauthn: true,
    async prepare(page) {
      await clearPasskeys(page);
      await registerAndNamePasskey(page);
    },
    scope: "Passkeys listed on the Security tab after one has been registered",
  },
  {
    slug: "change-email-dialog",
    publish: "img/guide/web/account-security/change-email-dialog.webp",
    frame: "desktop",
    route: "/platform/account/security",
    async prepare(page) {
      // The banner can arrive late, and once the dialog is open its button is out of reach.
      await page
        .getByRole("button", { name: "Reject all" })
        .click({ timeout: 5000 })
        .catch(() => undefined);
      await activate(page, /^change email$/i);
      await page.getByLabel(/new email address/i).fill("researcher@example.org");
      await settle(page, 900);
    },
    scope: "The first step of changing the account's email address, before any code is sent",
  },
  {
    slug: "connected-apps",
    publish: "img/guide/web/account-security/connected-apps.webp",
    frame: "desktop",
    route: "/platform/account",
    prepare: showConnectedApps,
    scope: "Connected apps on the Security tab with write permission and an example workbook edit",
  },
  {
    slug: "connected-apps-disconnect",
    publish: "img/guide/web/account-security/connected-apps-disconnect.webp",
    frame: "desktop",
    route: "/platform/account",
    prepare: (page) => showConnectedApps(page, true),
    scope: "Confirmation before disconnecting an app from your account",
  },
  {
    slug: "api-keys-table",
    publish: "img/guide/web/account-security/api-keys-table.webp",
    frame: "desktop",
    route: "/platform/account/api-keys",
    async prepare(page) {
      await removeExistingApiKeys(page);
      await activate(page, /create api key/i);
      await settle(page, 1400);
      const name = page.getByRole("textbox").first();
      if (await name.isVisible().catch(() => false)) {
        await name.fill("Field laptop");
        await activate(page, /^(create|generate|save)/i);
        await settle(page, 3000);
      }
      // The creation dialog shows the secret exactly once. Close it through its
      // own control and refuse to capture until it is gone; Escape is not
      // enough, and a screenshot taken with it open would publish the key.
      await activate(page, /^(done|close|i have copied)/i);
      await settle(page, 1500);
      await page.reload({ waitUntil: "networkidle" });
      await settle(page, 1500);
      await assertNoSecretVisible(page);
    },
    scope: "API keys tab listing an active key; the one-time secret is never captured",
  },
  {
    slug: "last-used-badge",
    publish: "img/guide/web/account-security/last-used-badge.webp",
    frame: "desktop",
    route: "/platform",
    // The badge is driven by a cookie the last sign-in wrote, so this shot keeps
    // the seeded session and signs out of it rather than starting anonymous.
    async prepare(page) {
      await page
        .getByRole("button", { name: /seed user/i })
        .first()
        .click();
      await settle(page, 1200);
      await page
        .getByRole("menuitem", { name: /sign out|log out/i })
        .or(page.getByRole("button", { name: /sign out|log out/i }))
        .first()
        .click();
      await page.waitForURL(/\/(login|$)/, { timeout: 20_000 }).catch(() => undefined);
      await page.goto(page.url().replace(/\/[^/]*$/, "/login"), { waitUntil: "networkidle" });
      // Signing out leaves a destructive "Error" toast behind (a request fires
      // against the just-ended session and 401s). It does not auto-dismiss, so
      // close it the way a reader would rather than hide it with CSS.
      await settle(page, 2500);
      await dismissToasts(page);
      await settle(page, 1200);
    },
    scope: "Login page with the Last used badge on the previously used sign-in method",
  },
  {
    slug: "passkey-flows",
    publish: "img/guide/web/account-security/passkey-flows.webm",
    frame: "desktop",
    route: "/platform/account/security",
    webauthn: true,
    prepare: clearPasskeys,
    perform: registerAndNamePasskey,
    tailSeconds: 2,
    scope: "Registering a passkey with a platform authenticator, then naming it",
  },
  {
    slug: "workbook-version-history",
    publish: "img/guide/web/workbook-version-history.webp",
    frame: "desktop",
    route: async () => `/platform/workbooks/${await workbookId(SEED_WORKBOOK)}`,
    async prepare(page) {
      // The seed fixture ships a single version, so publish once more to give
      // the history something to be a history of.
      await activate(page, /^publish/i).catch(() => undefined);
      await settle(page, 2500);
      await activate(page, /^(publish|confirm)/i).catch(() => undefined);
      await settle(page, 2500);
      await activate(page, /version history|^v\d/i).catch(() => undefined);
      await settle(page, 2000);
    },
    scope: "Workbook version history with the current and an earlier published version",
  },
];

export const SHOTS_BY_SLUG = new Map(SHOTS.map((shot) => [shot.slug, shot]));

/** Playwright reaches the virtual authenticator only through raw CDP. */
export async function enableVirtualAuthenticator(session: CDPSession): Promise<void> {
  await session.send("WebAuthn.enable");
  await session.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      automaticPresenceSimulation: true,
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      protocol: "ctap2",
      transport: "internal",
    },
  });
}
