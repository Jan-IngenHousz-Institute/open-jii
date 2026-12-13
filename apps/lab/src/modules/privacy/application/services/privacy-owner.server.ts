// Offline owner task only. This module is never imported by an RPC or plugin.
import { and, eq, inArray, or, sql } from "drizzle-orm";

import { domainTransaction } from "../../../../common/transaction.server.ts";
import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { typeFieldSchema, validateTypeFields } from "../../../equipment/core/rules/type-fields.ts";
import {
  emptyRetentionCounts,
  retentionCounts,
  retentionResult,
} from "../../core/models/retention-result.ts";
import type { RetentionCounts } from "../../core/models/retention-result.ts";
import { retentionBinding, retentionOperator, retentionUuid } from "../../core/models/retention.ts";
import type { RetentionBinding, RetentionCommand } from "../../core/models/retention.ts";
import { operatorIdentifierHash } from "../../core/rules/privacy-identifiers.server.ts";
import { replaceText } from "../../core/rules/privacy-text.server.ts";
import { parseRetentionManifest } from "../../infrastructure/adapters/retention-manifest.server.ts";
import { createManifestReader } from "../../infrastructure/adapters/retention-object.server.ts";
import {
  containsReference,
  personalScope,
} from "../../infrastructure/repositories/personal-data.repository.server.ts";
import {
  personalSeedActions,
  planSeedTextRedactions,
  redactSeedActors,
  redactSeedText,
} from "../../infrastructure/repositories/seeds-privacy.repository.server.ts";
import { closeAccount } from "../use-cases/close-account/close-account.server.ts";
import { redactApprovedPersonInTransaction } from "../use-cases/redact-approved-person/redact-approved-person.server.ts";
import {
  assertRetentionOperator,
  loadRetentionSnapshot,
  registerRetentionSnapshotInTransaction,
  retentionTransaction,
} from "./retention-ledger.server.ts";

function redactJson(value: s.JsonValue, aliases: string[], tombstone: string): s.JsonValue {
  if (typeof value === "string") return replaceText(value, aliases, tombstone);
  if (Array.isArray(value)) return value.map((v) => redactJson(v, aliases, tombstone));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, redactJson(v, aliases, tombstone)]),
    );
  return value;
}
// Only structural facts remain in an event about the erased person. Custody,
// request and project foreign keys remain in their authoritative tables.
const retainedEventFields = new Set([
  "proposalId",
  "reference",
  "messageId",
  "lineId",
  "siteId",
  "day",
  "allocationId",
  "reservationId",
  "requestId",
  "personId",
  "projectId",
  "locationId",
  "typeId",
  "parentId",
  "childId",
  "status",
  "previousStatus",
  "decision",
  "quantity",
  "startsAt",
  "endsAt",
  "expectedEndAt",
  "endedAt",
  "convertedReservation",
  "version",
  "caseId",
  "requestKind",
  "reviewAt",
  "redactedEventIds",
  "eventsRedacted",
  "custodyRecordsPreserved",
]);
export async function runApprovedErasure(
  db: Database,
  caseId: string,
  operatorId: string,
  execute = false,
) {
  return domainTransaction(db, (tx) =>
    runApprovedErasureInTransaction(tx, caseId, operatorId, execute),
  );
}

// Offline composition seam: all original checks and effects stay inside the
// caller's transaction. Acquiring the common lock here also protects callers
// which did not enter through domainTransaction; never nest that wrapper.
export async function runApprovedErasureInTransaction(
  tx: Transaction,
  caseId: string,
  operatorId: string,
  execute = false,
) {
  await tx.execute(sql`select pg_advisory_xact_lock(742013)`);
  const identity = await tx.execute<{ owner: boolean }>(
    sql`select current_user = pg_get_userbyid(relowner) as owner from pg_class where oid = 'public.events'::regclass`,
  );
  if (!identity[0]?.owner)
    throw new Error("Erasure requires the offline database owner connection");
  const [request] = await tx
    .select()
    .from(s.privacyRequests)
    .where(eq(s.privacyRequests.id, caseId))
    .for("update");
  return planApprovedErasure(tx, request, caseId, operatorId, execute);
}

type ApprovedErasureCase = Pick<
  typeof s.privacyRequests.$inferSelect,
  "id" | "userId" | "kind" | "status" | "decidedBy" | "decisionReason"
>;
// This planner is private. Its two callers have already proved the owner role
// and domain lock, using either a real case or a validated replay-only view.
async function planApprovedErasure(
  tx: Transaction,
  request: ApprovedErasureCase | undefined,
  caseId: string,
  operatorId: string,
  execute: boolean,
) {
  if (
    !request ||
    request.kind !== "erasure" ||
    request.status !== "approved" ||
    !request.decidedBy ||
    !request.decisionReason
  )
    throw new Error("An approved, reasoned erasure decision is required");
  const [operator] = await tx.select().from(s.user).where(eq(s.user.id, operatorId)).for("update");
  const [closedOperator] = await tx
    .select()
    .from(s.accountClosures)
    .where(eq(s.accountClosures.userId, operatorId));
  if (
    !operator ||
    closedOperator ||
    operator.banned ||
    operator.accessStatus !== "approved" ||
    !operator.role?.split(",").includes("admin") ||
    operatorId === request.userId
  )
    throw new Error("An independent current administrator must execute erasure");
  const scope = await personalScope(tx, request.userId);
  if (scope.conflictingLinkedPeople.length)
    throw new Error("Resolve conflicting contact identity links before erasure");
  if (scope.ambiguousCustody > 0 || scope.allocations.some((a) => a.status === "active"))
    throw new Error("Active custody prevents erasure execution");
  const relatedAssets = scope.allocations.map((a) => a.assetId);
  const tombstone = `erased:${request.id}`;
  const aliases = [
    scope.user.id,
    scope.user.email,
    scope.user.name,
    ...scope.operatorIds,
    ...scope.people.flatMap((p) => [p.name, p.email, p.openjiiUserId]),
  ].filter((v): v is string => !!v);
  // Legacy structural account ids must not block actor erasure. Keep the
  // complete aliases for descriptive text; exclude only the Lab id when
  // inspecting protected identifiers/JSON, as in the foundation contract.
  const seedTextPlan = await planSeedTextRedactions(
    tx,
    aliases,
    tombstone,
    aliases.filter((alias) => alias !== scope.user.id),
  );
  const seedActions = await personalSeedActions(tx, scope.user.id);
  const seedCount = seedActions.actions.reduce((count, group) => count + group.records.length, 0);
  const redact = (v: string | null) => (v === null ? null : replaceText(v, aliases, tombstone));
  const allEvents = await tx.select().from(s.events);
  const changedEvents = allEvents.flatMap((event) => {
    const subject =
      event.actor === scope.user.id || containsReference(event.payload, scope.references);
    const scrubbed = redactJson(event.payload, aliases, tombstone);
    const payload =
      subject && scrubbed && !Array.isArray(scrubbed) && typeof scrubbed === "object"
        ? {
            ...Object.fromEntries(
              Object.entries(scrubbed).filter(([k]) => retainedEventFields.has(k)),
            ),
            privacyRedacted: true,
          }
        : scrubbed;
    const actor = event.actor === scope.user.id ? tombstone : event.actor;
    return actor !== event.actor || JSON.stringify(event.payload) !== JSON.stringify(payload)
      ? [{ ...event, actor, payload: payload as s.JsonObject }]
      : [];
  });
  const result = {
    caseId,
    execute,
    tombstone,
    people: scope.people.length,
    requests: scope.requests.length,
    proposals: scope.proposals.length,
    proposalMessages: scope.proposalMessages.length,
    allocations: scope.allocations.length,
    events: changedEvents.length,
    seedActors: seedCount,
    seedTextRows: seedTextPlan.length,
  };
  if (!execute) return result;
  await tx.execute(sql`select pg_advisory_xact_lock(742015)`);
  for (const id of scope.operatorIds)
    await tx
      .insert(s.telemetryPrivacySuppressions)
      .values({ identifierHash: operatorIdentifierHash(id) })
      .onConflictDoNothing();
  await closeAccount(tx, scope.user.id);
  await tx.insert(s.user).values({
    id: tombstone,
    name: "Former account",
    email: `${request.id}@erased.invalid`,
    role: "user",
    banned: true,
    accessStatus: "revoked",
  });
  await tx.insert(s.accountClosures).values({ userId: tombstone });
  await redactSeedText(tx, caseId, seedTextPlan);
  const seedActorsRedacted = await redactSeedActors(tx, scope.user.id, request.id, tombstone);
  for (const event of changedEvents) {
    await tx.execute(
      sql`insert into privacy_owner.event_redactions(event_id, case_id, actor, payload) values (${event.id}, ${caseId}, ${event.actor}, ${JSON.stringify(event.payload)}::jsonb)`,
    );
    await tx
      .update(s.events)
      .set({ actor: event.actor, payload: event.payload })
      .where(eq(s.events.id, event.id));
  }
  for (const person of scope.people)
    await tx
      .update(s.people)
      .set({
        name: "Former account",
        email: null,
        openjiiUserId: null,
        userId: person.userId === scope.user.id ? tombstone : null,
        deactivatedAt: new Date(),
      })
      .where(eq(s.people.id, person.id));
  const ownedProposals = new Set(scope.proposals.map((proposal) => proposal.id));
  for (const row of await tx.select().from(s.proposals)) {
    const owned = ownedProposals.has(row.id);
    await tx
      .update(s.proposals)
      .set({
        requesterUserId: owned ? tombstone : row.requesterUserId,
        decidedBy: row.decidedBy === scope.user.id ? tombstone : row.decidedBy,
        title: owned ? "Erased proposal" : (redact(row.title) ?? ""),
        aim: owned ? "" : (redact(row.aim) ?? ""),
        experimentUrl: owned ? "" : (redact(row.experimentUrl) ?? ""),
        otherMeasurement: owned ? "" : (redact(row.otherMeasurement) ?? ""),
        text: owned ? "" : (redact(row.text) ?? ""),
        decisionReason: owned ? null : redact(row.decisionReason),
        cancelReason: owned ? null : redact(row.cancelReason),
        draftState: owned ? null : row.draftState,
        suggestionNotices: owned ? [] : row.suggestionNotices,
        status:
          owned && ["draft", "submitted", "changes_requested", "approved"].includes(row.status)
            ? "cancelled"
            : row.status,
      })
      .where(eq(s.proposals.id, row.id));
  }
  for (const row of await tx.select().from(s.proposalSites))
    await tx
      .update(s.proposalSites)
      .set({
        name: ownedProposals.has(row.proposalId) ? "Erased site" : (redact(row.name) ?? ""),
        place: ownedProposals.has(row.proposalId) ? "" : (redact(row.place) ?? ""),
      })
      .where(eq(s.proposalSites.id, row.id));
  for (const row of await tx.select().from(s.proposalLines)) {
    const owned = ownedProposals.has(row.proposalId);
    await tx
      .update(s.proposalLines)
      .set({
        itemName: owned ? "Erased item" : (redact(row.itemName) ?? ""),
        researcherReason: owned
          ? "Removed during approved erasure"
          : (redact(row.researcherReason) ?? ""),
        ruleReasons: owned ? [] : row.ruleReasons.map((reason) => redact(reason) ?? ""),
        teamNote: owned ? "Removed during approved erasure" : (redact(row.teamNote) ?? ""),
        handedOverBy: row.handedOverBy === scope.user.id ? tombstone : row.handedOverBy,
      })
      .where(eq(s.proposalLines.id, row.id));
  }
  for (const row of await tx.select().from(s.proposalMessages))
    await tx
      .update(s.proposalMessages)
      .set({
        authorUserId: row.authorUserId === scope.user.id ? tombstone : row.authorUserId,
        body:
          ownedProposals.has(row.proposalId) || row.authorUserId === scope.user.id
            ? "Message removed during approved erasure."
            : (redact(row.body) ?? ""),
      })
      .where(eq(s.proposalMessages.id, row.id));
  for (const row of await tx.select().from(s.kitRules))
    await tx
      .update(s.kitRules)
      .set({
        updatedBy: row.updatedBy === scope.user.id ? tombstone : row.updatedBy,
        reason: redact(row.reason) ?? "",
      })
      .where(eq(s.kitRules.key, row.key));
  for (const row of await tx.select().from(s.kitParameters))
    await tx
      .update(s.kitParameters)
      .set({
        updatedBy: row.updatedBy === scope.user.id ? tombstone : row.updatedBy,
      })
      .where(eq(s.kitParameters.key, row.key));
  for (const row of await tx.select().from(s.requests))
    await tx
      .update(s.requests)
      .set({
        decidedBy: row.decidedBy === scope.user.id ? tombstone : row.decidedBy,
        notes: scope.requests.some((r) => r.id === row.id) ? null : redact(row.notes),
        status:
          scope.requests.some((r) => r.id === row.id) &&
          ["requested", "approved"].includes(row.status)
            ? "cancelled"
            : row.status,
      })
      .where(eq(s.requests.id, row.id));
  for (const row of await tx.select().from(s.allocations))
    await tx
      .update(s.allocations)
      .set({
        createdBy: row.createdBy === scope.user.id ? tombstone : row.createdBy,
        purpose: scope.allocations.some((a) => a.id === row.id) ? null : redact(row.purpose),
        notes: scope.allocations.some((a) => a.id === row.id) ? null : redact(row.notes),
        status:
          scope.allocations.some((a) => a.id === row.id) && row.status === "planned"
            ? "cancelled"
            : row.status,
      })
      .where(eq(s.allocations.id, row.id));
  for (const row of await tx.select().from(s.projects))
    await tx
      .update(s.projects)
      .set({
        name: redact(row.name) ?? "",
        notes: scope.projects.some((p) => p.id === row.id) ? null : redact(row.notes),
      })
      .where(eq(s.projects.id, row.id));
  for (const row of await tx.select().from(s.locations))
    await tx
      .update(s.locations)
      .set({
        name: redact(row.name) ?? "",
        address: redact(row.address) ?? "",
      })
      .where(eq(s.locations.id, row.id));
  const types = new Map(
    (await tx.select().from(s.assetTypes)).map((type) => [type.id, type.fieldSchema]),
  );
  for (const row of await tx.select().from(s.assets)) {
    const definitions = typeFieldSchema.parse(types.get(row.typeId));
    const fieldValues = validateTypeFields(definitions, row.fieldValues);
    for (const [key, value] of Object.entries(fieldValues)) {
      const spec = definitions[key];
      if (spec.type !== "text" || typeof value !== "string" || value === redact(value)) continue;
      if (spec.required) fieldValues[key] = "redacted".slice(0, spec.maxLength ?? 2000);
      else delete fieldValues[key];
    }
    validateTypeFields(definitions, fieldValues);
    const personalTelemetry =
      !!row.lastSeenBy &&
      scope.identities.some(
        (id) => operatorIdentifierHash(id) === operatorIdentifierHash(row.lastSeenBy ?? ""),
      );
    await tx
      .update(s.assets)
      .set({
        notes: redact(row.notes),
        supplier: redact(row.supplier),
        fieldValues,
        externalIds: redactJson(row.externalIds, aliases, tombstone) as typeof row.externalIds,
        lastSeenBy: personalTelemetry ? null : redact(row.lastSeenBy),
        lastSeenLat: personalTelemetry ? null : row.lastSeenLat,
        lastSeenLon: personalTelemetry ? null : row.lastSeenLon,
      })
      .where(eq(s.assets.id, row.id));
  }
  for (const row of await tx.select().from(s.errors))
    await tx
      .update(s.errors)
      .set({
        openedBy: row.openedBy === scope.user.id ? tombstone : (redact(row.openedBy) ?? tombstone),
        resolvedBy: row.resolvedBy === scope.user.id ? tombstone : redact(row.resolvedBy),
        message: redact(row.message) ?? "",
        resolution: redact(row.resolution),
      })
      .where(eq(s.errors.id, row.id));
  for (const row of await tx.select().from(s.unregisteredDevices)) {
    if (row.sampleName !== redact(row.sampleName))
      await tx
        .update(s.unregisteredDevices)
        .set({ sampleName: redact(row.sampleName) })
        .where(eq(s.unregisteredDevices.id, row.id));
  }
  const eventIds = new Set(changedEvents.map((e) => e.id));
  for (const row of await tx.select().from(s.notificationOutbox)) {
    if (
      row.recipientUserId !== scope.user.id &&
      !(row.eventId && eventIds.has(row.eventId)) &&
      !containsReference(row.message, scope.references) &&
      JSON.stringify(row.message) === JSON.stringify(redactJson(row.message, aliases, tombstone))
    )
      continue;
    await tx
      .update(s.notificationOutbox)
      .set({
        recipientUserId: row.recipientUserId === scope.user.id ? tombstone : row.recipientUserId,
        message: {
          event: "test",
          requestId: null,
          items: "",
          startsAt: "",
          endsAt: "",
        },
        status: ["pending", "sending"].includes(row.status) ? "skipped" : row.status,
        claimToken: null,
        finishedAt: row.finishedAt ?? new Date(),
        lastError: null,
      })
      .where(eq(s.notificationOutbox.id, row.id));
  }
  await tx
    .delete(s.session)
    .where(or(eq(s.session.userId, scope.user.id), eq(s.session.impersonatedBy, scope.user.id)));
  await tx.delete(s.account).where(eq(s.account.userId, scope.user.id));
  await tx
    .delete(s.notificationPreferences)
    .where(eq(s.notificationPreferences.userId, scope.user.id));
  await tx.delete(s.accessRequests).where(eq(s.accessRequests.userId, scope.user.id));
  await tx
    .update(s.termsAcceptances)
    .set({ userId: tombstone })
    .where(eq(s.termsAcceptances.userId, scope.user.id));
  for (const row of await tx.select().from(s.privacyRequests))
    await tx
      .update(s.privacyRequests)
      .set({
        userId: row.userId === scope.user.id ? tombstone : row.userId,
        decidedBy: row.decidedBy === scope.user.id ? tombstone : row.decidedBy,
        note: row.userId === scope.user.id ? "" : (redact(row.note) ?? ""),
        decisionReason: redact(row.decisionReason),
      })
      .where(eq(s.privacyRequests.id, row.id));
  for (const row of await tx.select().from(s.verification))
    if (row.identifier !== redact(row.identifier) || row.value !== redact(row.value))
      await tx.delete(s.verification).where(eq(s.verification.id, row.id));
  await tx.delete(s.accountClosures).where(eq(s.accountClosures.userId, scope.user.id));
  await tx.delete(s.user).where(eq(s.user.id, scope.user.id));
  await tx
    .update(s.privacyRequests)
    .set({ status: "completed", completedAt: new Date() })
    .where(
      and(eq(s.privacyRequests.userId, tombstone), sql`${s.privacyRequests.status} <> 'completed'`),
    );
  await tx.insert(s.events).values({
    actor: operatorId,
    kind: "privacy_erased",
    payload: {
      userId: tombstone,
      caseId,
      eventsRedacted: changedEvents.length,
      seedActorsRedacted,
      seedTextRowsRedacted: seedTextPlan.length,
      redactedEventIds: changedEvents.map((event) => event.id),
      custodyRecordsPreserved: scope.allocations.length,
    },
  });
  return { ...result, relatedAssets: relatedAssets.length };
}

// Never exported: the virtual case is a read-only projection of the private,
// bound ledger. It is not an RPC, CLI argument, or general caller-supplied case.
async function previewRestoredErasure(
  tx: Transaction,
  setId: string,
  expected: RetentionBinding,
  decisionId: string,
  operatorId: string,
) {
  await tx.execute(sql`select pg_advisory_xact_lock(742013)`);
  await assertRetentionOperator(tx, operatorId);
  const snapshot = await loadRetentionSnapshot(tx, setId, expected, operatorId);
  const decision = snapshot.manifest.decisions.find((item) => item.id === decisionId);
  if (!decision || decision.kind !== "erase_account" || Date.parse(decision.notBefore) > Date.now())
    throw new Error("Current approved replay decision is required");
  const [request] = await tx
    .select()
    .from(s.privacyRequests)
    .where(eq(s.privacyRequests.id, decision.caseId))
    .for("update");
  if (request) {
    if (request.userId !== decision.subject.id) throw new Error("Replay case subject mismatch");
    return runApprovedErasureInTransaction(tx, decision.caseId, operatorId, false);
  }
  return planApprovedErasure(
    tx,
    {
      id: decision.caseId,
      userId: decision.subject.id,
      kind: "erasure",
      status: "approved",
      decidedBy: operatorId,
      decisionReason: "Restored owner-approved retention decision",
    },
    decision.caseId,
    operatorId,
    false,
  );
}

function addRetentionCounts(total: RetentionCounts, addition: RetentionCounts) {
  for (const key of retentionCounts.keyof().options) total[key] += addition[key];
  retentionCounts.parse(total);
}

/** Fixed offline CLI dispatcher only; never imported by an RPC or plugin. */
export function runOwnerRetentionCommand(
  db: Database,
  command: RetentionCommand,
  readManifest?: ReturnType<typeof createManifestReader>,
) {
  const operatorId = retentionOperator.parse(command.operatorId);
  if (command.operation !== "retention" && command.operation !== "replay")
    throw new Error("Unknown retention operation");
  if (typeof command.execute !== "boolean") throw new Error("Invalid retention mode");
  const id = retentionUuid.parse(
    command.operation === "retention" ? command.decisionSetId : command.manifestId,
  );
  const expected =
    command.operation === "replay" || command.execute
      ? retentionBinding.parse(command.expected)
      : undefined;
  return retentionTransaction(db, operatorId, async (tx) => {
    const [existing] = await tx.select().from(s.retentionSets).where(eq(s.retentionSets.id, id));
    let binding: RetentionBinding;
    if (existing) {
      binding =
        expected ??
        retentionBinding.parse({
          schemaVersion: existing.schemaVersion,
          objectVersion: existing.objectVersion,
          manifestDigest: existing.manifestDigest,
        });
    } else {
      if (command.execute) throw new Error("An immutable preview snapshot is required");
      const object = await (readManifest ?? createManifestReader(process.env))(id, expected);
      const parsed = parseRetentionManifest(
        Buffer.from(object.canonical),
        expected?.manifestDigest,
      );
      if (
        parsed.manifest.id !== id ||
        (expected && object.objectVersion !== expected.objectVersion)
      )
        throw new Error("Manifest response binding mismatch");
      const registered = await registerRetentionSnapshotInTransaction(
        tx,
        parsed.canonical,
        object.objectVersion,
        operatorId,
      );
      binding = retentionBinding.parse({
        schemaVersion: registered.schemaVersion,
        objectVersion: registered.objectVersion,
        manifestDigest: registered.manifestDigest,
      });
    }
    const snapshot = await loadRetentionSnapshot(tx, id, binding, operatorId);
    const outcomes = await tx
      .select({ id: s.retentionOutcomes.decisionId })
      .from(s.retentionOutcomes)
      .where(
        inArray(
          s.retentionOutcomes.decisionId,
          snapshot.manifest.decisions.map((decision) => decision.id),
        ),
      )
      .limit(26);
    const applied = new Set(outcomes.map((outcome) => outcome.id));
    const total = emptyRetentionCounts();
    for (const decision of snapshot.manifest.decisions) {
      if (applied.has(decision.id)) {
        total.decisions++;
        total.alreadyApplied++;
        continue;
      }
      if (decision.kind !== "retain" && Date.parse(decision.notBefore) > Date.now())
        throw new Error("Retention deletion decision is not yet due");
      if (decision.kind === "redact_person") {
        addRetentionCounts(
          total,
          await redactApprovedPersonInTransaction(tx, decision.id, operatorId, command.execute),
        );
        continue;
      }
      const counts = { ...emptyRetentionCounts(), decisions: 1 };
      if (decision.kind === "retain") {
        const table = decision.subject.kind === "account" ? s.user : s.people;
        const [subject] = await tx
          .select({ id: table.id })
          .from(table)
          .where(eq(table.id, decision.subject.id))
          .limit(1);
        if (!subject) throw new Error("Retained subject was not found");
        counts.retained = 1;
      } else {
        const [request] = await tx
          .select()
          .from(s.privacyRequests)
          .where(eq(s.privacyRequests.id, decision.caseId))
          .for("update");
        if (request && request.userId !== decision.subject.id)
          throw new Error("Retention case subject mismatch");
        if (!request && command.operation !== "replay")
          throw new Error("An approved erasure case is required");
        if (!request && command.execute)
          await tx.insert(s.privacyRequests).values({
            id: decision.caseId,
            userId: decision.subject.id,
            kind: "erasure",
            status: "approved",
            decidedBy: operatorId,
            decidedAt: new Date(),
            note: "Restored offline owner decision",
            decisionReason: "Restored owner-approved retention decision",
          });
        const result =
          !request && !command.execute
            ? await previewRestoredErasure(tx, id, binding, decision.id, operatorId)
            : await runApprovedErasureInTransaction(
                tx,
                decision.caseId,
                operatorId,
                command.execute,
              );
        counts.accountErasures = 1;
        counts.people = result.people;
        counts.requests = result.requests;
        counts.proposals = result.proposals;
        counts.proposalMessages = result.proposalMessages;
        counts.allocations = result.allocations;
        counts.events = result.events;
        // The legacy executor counts one related asset reference per allocation.
        counts.relatedAssets = result.allocations;
        counts.seedActors = result.seedActors;
        counts.seedTextRows = result.seedTextRows;
      }
      addRetentionCounts(total, counts);
      if (command.execute)
        await tx
          .insert(s.retentionOutcomes)
          .values({ decisionId: decision.id, operatorId, counts });
    }
    return retentionResult.parse({
      operation: command.operation,
      execute: command.execute,
      ...binding,
      ...total,
      ...(command.operation === "retention" ? { decisionSetId: id } : { manifestId: id }),
    });
  });
}
