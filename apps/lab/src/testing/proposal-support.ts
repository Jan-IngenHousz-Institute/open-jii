import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, vi } from "vitest";

import { domainTransaction } from "../common/transaction.server.ts";
import * as s from "../db/schema.ts";
import { reviewProposal } from "../modules/equipment/application/services/proposal-review.server.ts";
import { writeEvent } from "../modules/equipment/application/services/register-events.server.ts";
import { bootstrapTypes } from "../modules/equipment/application/use-cases/bootstrap-instrument-types/bootstrap-instrument-types.server.ts";
import { bootstrapKitRules } from "../modules/equipment/application/use-cases/bootstrap-kit-rules/bootstrap-kit-rules.server.ts";
import { previewProposal } from "../modules/equipment/application/use-cases/preview-proposal/preview-proposal.server.ts";
import { readProposal } from "../modules/equipment/application/use-cases/read-proposal/read-proposal.server.ts";
import { saveProposalDraft } from "../modules/equipment/application/use-cases/save-proposal-draft/save-proposal-draft.server.ts";
import { submitProposal } from "../modules/equipment/application/use-cases/submit-proposal/submit-proposal.server.ts";
import { emptyProposalDraft } from "../modules/equipment/core/rules/proposal-answers.ts";
import { notificationEvents } from "../modules/notifications/core/models/notification.ts";
import type { ProposalNotificationEvent } from "../modules/notifications/core/models/notification.ts";
import { encryptWebhook } from "../modules/notifications/infrastructure/adapters/webhook-secrets.server.ts";
import { testDatabase } from "./database.ts";
export function proposalSupportContext() {
  let store: Awaited<ReturnType<typeof testDatabase>>;
  const owner = { id: "support-owner", role: "user" },
    admin = { id: "support-admin", role: "admin" },
    other = { id: "support-other", role: "user" };
  const title = "PRIVATE <script>alert(1)</script> @everyone";
  const env = {
    AUTH_PROVIDERS: "github",
    AUTH_GITHUB_CLIENT_ID: "fixture",
    AUTH_GITHUB_CLIENT_SECRET: "fixture",
    NOTIFICATIONS_EMAIL_ADAPTER: "console",
    NOTIFICATIONS_ENCRYPTION_KEY: "ab".repeat(32),
    BETTER_AUTH_URL: "https://localhost:3100",
  };
  let locationId: string;
  function answers() {
    const state = emptyProposalDraft("ambyte");
    Object.assign(state.answers, {
      title,
      aim: "PRIVATE AIM",
      setting: "field",
      collectOn: `${new Date().getUTCFullYear() + 2}-03-01`,
      returnBy: `${new Date().getUTCFullYear() + 2}-03-10`,
    });
    Object.assign(state.answers.sites[0], {
      name: "PRIVATE SITE",
      place: "PRIVATE PLACE",
      plots: "4",
      continuousPlots: "4",
      mainsNearby: false,
      internet: "institute_wifi",
      mobile: "good",
      exposed: false,
      shaded: false,
    });
    return state;
  }
  async function draft(actor = owner) {
    const state = answers();
    state.suggestionFingerprint = (await previewProposal(store.db, actor, state)).fingerprint;
    const saved = await saveProposalDraft(store.db, actor, {
      id: randomUUID(),
      version: null,
      state,
    });
    return { ...saved, state };
  }
  async function submitted(actor = owner) {
    const saved = await draft(actor);
    await submitProposal(store.db, actor, saved);
    return readProposal(store.db, actor, saved.id);
  }
  async function approved() {
    let data = await submitted();
    await reviewProposal(store.db, admin, {
      action: "linkSite",
      id: data.proposal.id,
      version: data.proposal.version,
      siteId: data.sites[0].id,
      locationId,
    });
    data = await readProposal(store.db, admin, data.proposal.id);
    await reviewProposal(store.db, admin, {
      action: "approve",
      id: data.proposal.id,
      version: data.proposal.version,
      capacityAcknowledged: true,
      lines: data.lines.map((line) => ({
        id: line.id,
        quantity: line.itemKey === "battery_pack" ? 0 : line.requestedQuantity,
        note: "PRIVATE TEAM NOTE",
        tags: [],
      })),
    });
    return readProposal(store.db, admin, data.proposal.id);
  }
  async function emit(id: string, event: ProposalNotificationEvent, actor = admin.id) {
    return domainTransaction(store.db, (tx) =>
      writeEvent(tx, actor, event, null, {
        proposalId: id,
        withChanges: true,
        body: "PRIVATE BODY",
        siteName: "PRIVATE SITE",
      }),
    );
  }
  async function notices(eventId: string) {
    return store.db
      .select()
      .from(s.notificationOutbox)
      .where(eq(s.notificationOutbox.eventId, eventId));
  }
  beforeEach(async () => {
    store = await testDatabase(5, true);
    await bootstrapTypes(store.db);
    await bootstrapKitRules(store.db);
    for (const [index, actor] of [owner, admin, other].entries()) {
      await store.db.insert(s.user).values({
        ...actor,
        name: actor.id,
        email: `${actor.id}@example.invalid`,
        emailVerified: true,
        accessStatus: "approved",
      });
      await store.db.insert(s.account).values({
        id: `account-${actor.id}`,
        userId: actor.id,
        providerId: "github",
        accountId: String(123470 + index),
      });
    }
    const [location] = await store.db
      .insert(s.locations)
      .values({ name: "Store", address: "Institute", kind: "storage" })
      .returning();
    locationId = location.id;
    for (const channel of ["slack", "discord", "email"] as const)
      await store.db.insert(s.notificationSettings).values({
        channel,
        enabled: true,
        events: [...notificationEvents],
        ...(channel === "email"
          ? {}
          : {
              encryptedWebhook: encryptWebhook(
                channel,
                channel === "slack"
                  ? "https://hooks.slack.com/services/local/fixture/only"
                  : "https://discord.com/api/webhooks/123/localfixture",
                env,
              ),
            }),
      });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await store?.dispose();
  });
  return {
    get store() {
      return store;
    },
    get locationId() {
      return locationId;
    },
    owner,
    other,
    admin,
    title,
    env,
    answers,
    draft,
    submitted,
    approved,
    emit,
    notices,
  };
}
