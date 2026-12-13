import { and, eq, inArray, ne, or, sql } from "drizzle-orm";

import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { personalSeedActions } from "./seeds-privacy.repository.server.ts";

function exportTooLarge(): never {
  throw new Error(
    "Your data exceeds the download limit. Ask for a reviewed copy through /legal/privacy.",
  );
}
async function readRows<T>(
  query: PromiseLike<T[]> & { limit: (limit: number) => PromiseLike<T[]> },
  maxRows?: number,
): Promise<T[]> {
  const rows = await (maxRows === undefined ? query : query.limit(maxRows + 1));
  if (maxRows !== undefined && rows.length > maxRows) exportTooLarge();
  return rows;
}

// Matching a verified email may find a manually entered contact, but must never
// claim a contact explicitly linked to a different account.
export async function personalScope(db: Database | Transaction, userId: string, maxRows?: number) {
  const [user] = await db.select().from(s.user).where(eq(s.user.id, userId));
  if (!user) throw new Error("Account was not found");
  const providerAccounts = await db
    .select({ provider: s.account.providerId, subject: s.account.accountId })
    .from(s.account)
    .where(eq(s.account.userId, userId));
  const operatorIds = [
    ...new Set(
      [
        user.openjiiUserId,
        ...providerAccounts.filter((a) => a.provider === "openjii").map((a) => a.subject),
      ].filter((id): id is string => !!id),
    ),
  ];
  const ownOperators = new Set(operatorIds.map((id) => id.toLowerCase()));
  const candidates = await readRows(
    db
      .select()
      .from(s.people)
      .where(
        or(
          eq(s.people.userId, userId),
          user.emailVerified
            ? sql`lower(${s.people.email}) = ${user.email.toLowerCase()}`
            : undefined,
          inArray(sql`lower(${s.people.openjiiUserId})`, [...ownOperators]),
        ),
      ),
    maxRows,
  );
  const otherVerifiedEmails = new Set(
    (
      await readRows(
        db
          .select({
            id: s.user.id,
            email: s.user.email,
            verified: s.user.emailVerified,
          })
          .from(s.user)
          .where(
            and(
              ne(s.user.id, userId),
              eq(s.user.emailVerified, true),
              inArray(
                sql`lower(${s.user.email})`,
                candidates.flatMap((person) => (person.email ? [person.email.toLowerCase()] : [])),
              ),
            ),
          ),
        maxRows,
      )
    )
      .filter((u) => u.id !== userId && u.verified)
      .map((u) => u.email.toLowerCase()),
  );
  const conflictingLinkedPeople = candidates.filter(
    (p) =>
      p.userId === userId &&
      ((!!p.openjiiUserId && !ownOperators.has(p.openjiiUserId.toLowerCase())) ||
        (!!p.email && otherVerifiedEmails.has(p.email.toLowerCase()))),
  );
  const people = candidates.filter((p) => {
    if (p.userId && p.userId !== userId) return false;
    if (p.email && otherVerifiedEmails.has(p.email.toLowerCase())) return false;
    // A matching email must never overrule contradictory provider evidence.
    if (p.openjiiUserId && !ownOperators.has(p.openjiiUserId.toLowerCase())) return false;
    if (p.userId === userId) return true;
    const emailMatches =
      !!p.email && user.emailVerified && p.email.toLowerCase() === user.email.toLowerCase();
    const operatorMatches = !!p.openjiiUserId && ownOperators.has(p.openjiiUserId.toLowerCase());
    if (operatorMatches && p.email && !emailMatches) return false;
    return emailMatches || operatorMatches;
  });
  const personIds = new Set(people.map((p) => p.id));
  const requests = await readRows(
    db
      .select()
      .from(s.requests)
      .where(inArray(s.requests.requesterPersonId, [...personIds])),
    maxRows,
  );
  const proposals = await readRows(
    db.select().from(s.proposals).where(eq(s.proposals.requesterUserId, userId)),
    maxRows,
  );
  const proposalIds = new Set(proposals.map((proposal) => proposal.id));
  const proposalSites = await readRows(
    db
      .select()
      .from(s.proposalSites)
      .where(inArray(s.proposalSites.proposalId, [...proposalIds])),
    maxRows,
  );
  const proposalLines = await readRows(
    db
      .select()
      .from(s.proposalLines)
      .where(inArray(s.proposalLines.proposalId, [...proposalIds])),
    maxRows,
  );
  const proposalMessages = await readRows(
    db
      .select()
      .from(s.proposalMessages)
      .where(
        or(
          inArray(s.proposalMessages.proposalId, [...proposalIds]),
          eq(s.proposalMessages.authorUserId, userId),
        ),
      ),
    maxRows,
  );
  const allAllocations = await readRows(
    db
      .select()
      .from(s.allocations)
      .where(
        inArray(s.allocations.personId, [
          ...personIds,
          ...conflictingLinkedPeople.map((person) => person.id),
        ]),
      ),
    maxRows,
  );
  const ambiguousCustody = allAllocations.filter(
    (a) => a.status === "active" && conflictingLinkedPeople.some((p) => p.id === a.personId),
  ).length;
  const allocations = allAllocations.filter((a) => personIds.has(a.personId));
  const projects = await readRows(
    db
      .select()
      .from(s.projects)
      .where(inArray(s.projects.piPersonId, [...personIds])),
    maxRows,
  );
  const identities = [
    userId,
    ...operatorIds,
    ...people.flatMap((p) => [p.id, p.openjiiUserId]),
  ].filter((v): v is string => !!v);
  const references = new Set([
    ...identities,
    user.email,
    ...people.map((p) => p.email).filter((email): email is string => !!email),
    ...requests.map((r) => r.id),
    ...proposals.map((row) => row.id),
    ...proposalSites.map((row) => row.id),
    ...proposalLines.map((row) => row.id),
    ...proposalMessages.filter((row) => row.authorUserId === userId).map((row) => row.id),
    ...allocations.map((a) => a.id),
    ...projects.map((p) => p.id),
  ]);
  return {
    user,
    people,
    requests,
    proposals,
    proposalSites,
    proposalLines,
    proposalMessages,
    allocations,
    projects,
    identities,
    references,
    operatorIds,
    conflictingLinkedPeople,
    ambiguousCustody,
  };
}
export function containsReference(value: unknown, references: Set<string>): boolean {
  if (typeof value === "string") return references.has(value);
  if (Array.isArray(value)) return value.some((v) => containsReference(v, references));
  return (
    !!value &&
    typeof value === "object" &&
    Object.values(value).some((v) => containsReference(v, references))
  );
}
function ownReferences(value: s.JsonValue, references: Set<string>): string[] {
  if (typeof value === "string") return references.has(value) ? [value] : [];
  if (!value || typeof value !== "object") return [];
  return [...new Set(Object.values(value).flatMap((v) => ownReferences(v, references)))];
}
// Only documented reference fields and containers retain their names. Arbitrary
// JSON keys can themselves contain a third person's name or address.
const exportReferenceFields = new Set([
  "userId",
  "personId",
  "requesterPersonId",
  "requestId",
  "allocationId",
  "reservationId",
  "proposalId",
  "siteId",
  "lineId",
  "messageId",
  "projectId",
  "caseId",
  "email",
  "openjiiUserId",
  "before",
  "after",
  "nested",
  "changes",
]);
export function filteredPayload(
  value: s.JsonValue,
  references: Set<string>,
): s.JsonValue | undefined {
  if (typeof value === "string") return references.has(value) ? value : undefined;
  if (Array.isArray(value)) {
    const rows = value
      .map((item) => filteredPayload(item, references))
      .filter((item) => item !== undefined);
    return rows.length ? rows : undefined;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).flatMap<[string, s.JsonValue]>(([key, item]) => {
      if (!exportReferenceFields.has(key)) return [];
      const projected = filteredPayload(item, references);
      return projected === undefined ? [] : [[key, projected]];
    });
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return undefined;
}
const exportLimits = { maxBytes: 10 * 1024 * 1024, maxRecords: 10000 };
export async function exportPersonalData(db: Database, userId: string, limits = exportLimits) {
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`set transaction isolation level repeatable read, read only`);
    const scope = await personalScope(tx, userId, limits.maxRecords);
    // Bound the combined scope before constructing SQL IN/reference lists.
    // Otherwise individually bounded collections can exceed the driver's
    // parameter limit before the final export-size check runs.
    const scopeRecords = [
      scope.people,
      scope.requests,
      scope.proposals,
      scope.proposalSites,
      scope.proposalLines,
      scope.proposalMessages,
      scope.allocations,
      scope.projects,
    ].reduce((count, rows) => count + rows.length, 0);
    if (scopeRecords > limits.maxRecords) exportTooLarge();
    const profile = scope.user;
    const accounts = await readRows(
      tx
        .select({
          provider: s.account.providerId,
          subject: s.account.accountId,
          createdAt: s.account.createdAt,
        })
        .from(s.account)
        .where(eq(s.account.userId, userId)),
      limits.maxRecords,
    );
    const references = [...scope.references];
    const related = await readRows(
      tx
        .select()
        .from(s.events)
        .where(
          or(
            eq(s.events.actor, userId),
            // Extract string leaves in SQL, then match exact values, as containsReference does.
            sql`jsonb_path_query_array(${s.events.payload}, '$.** ? (@.type() == "string")') ?| ARRAY[${sql.join(
              references.map((reference) => sql`${reference}`),
              sql`, `,
            )}]::text[]`,
          ),
        ),
      limits.maxRecords,
    );
    const eventIds = new Set(related.map((e) => e.id));
    const ownRequestIds = new Set(scope.requests.map((r) => r.id));
    const ownProposalIds = new Set(scope.proposals.map((r) => r.id));
    const outbox = await readRows(
      tx
        .select()
        .from(s.notificationOutbox)
        .where(
          or(
            eq(s.notificationOutbox.recipientUserId, userId),
            inArray(s.notificationOutbox.eventId, [...eventIds]),
            inArray(sql`${s.notificationOutbox.message}->>'requestId'`, [...ownRequestIds]),
          ),
        ),
      limits.maxRecords,
    );
    const requests = scope.requests.map(({ decidedBy, notes, ...row }) => ({
      ...row,
      decidedByMe: decidedBy === userId,
      ...(related.some(
        (event) =>
          event.actor === userId &&
          event.kind === "request_created" &&
          event.payload.requestId === row.id,
      )
        ? { notes }
        : {}),
    }));
    return {
      schemaVersion: 3,
      excluded: [
        "Third-party free text; available on request via the rights process at /legal/privacy.",
        "Audit payloads contain only your exact references in documented fields; other values and arbitrary field names require human review.",
        "Notification bodies and other recipients are excluded. Recipient addresses are your current account address, not a stored delivery address. Request snapshots use your current request record, not third-party notification text.",
        "Request notes are included only when a request-created audit event records you as their author. Proposal messages you authored are included.",
      ],
      seeds: await personalSeedActions(tx, userId, limits.maxRecords),
      generatedAt: new Date().toISOString(),
      reviewedCopy:
        "Shared free text, audit payloads and notification bodies need a human review to protect other people. Contact the privacy contact in /legal/privacy for a complete access request, corrections or unlinked records. No credentials or other people's profiles are included.",
      profile: {
        id: profile.id,
        name: profile.name,
        email: profile.email,
        emailVerified: profile.emailVerified,
        image: profile.image,
        createdAt: profile.createdAt,
        updatedAt: profile.updatedAt,
        role: profile.role,
        accessStatus: profile.accessStatus,
        openjiiUserId: profile.openjiiUserId,
        admittedOrgId: profile.admittedOrgId,
        registered: profile.registered,
      },
      accounts,
      accountConnections: await readRows(
        tx
          .select({ connectedAt: s.accountConnections.createdAt })
          .from(s.accountConnections)
          .where(eq(s.accountConnections.userId, userId)),
        limits.maxRecords,
      ),
      accessRequests: await readRows(
        tx
          .select({
            name: s.accessRequests.name,
            organisation: s.accessRequests.organisation,
            reason: s.accessRequests.reason,
            submittedAt: s.accessRequests.submittedAt,
            decidedAt: s.accessRequests.decidedAt,
          })
          .from(s.accessRequests)
          .where(eq(s.accessRequests.userId, userId)),
        limits.maxRecords,
      ),
      people: scope.people,
      requests,
      proposals: scope.proposals.map(
        ({
          requesterUserId: _requester,
          decidedBy,
          decisionReason: _decision,
          cancelReason: _cancel,
          ...row
        }) => ({
          ...row,
          decidedByMe: decidedBy === userId,
        }),
      ),
      proposalSites: scope.proposalSites,
      proposalLines: scope.proposalLines.map(({ teamNote, handedOverBy, ...row }) => ({
        ...row,
        teamNotePresent: !!teamNote,
        handedOverByMe: handedOverBy === userId,
      })),
      proposalMessages: scope.proposalMessages.map(({ authorUserId, body, ...row }) => ({
        ...row,
        author: authorUserId === userId ? "you" : "administrator",
        ...(authorUserId === userId ? { body } : {}),
        type: "message",
      })),
      proposalSystemMessages: related
        .filter(
          (event) =>
            typeof event.payload.proposalId === "string" &&
            ownProposalIds.has(event.payload.proposalId),
        )
        .map((event) => ({
          id: event.id,
          proposalId: event.payload.proposalId,
          time: event.ts,
          type: event.kind,
          author:
            event.actor === userId
              ? "you"
              : event.actor.startsWith("system:")
                ? "system"
                : "administrator",
        })),
      proposalThreadAccess:
        "Other authors' message bodies and team notes are omitted. Request the full thread through the reviewed-access route at /legal/privacy.",
      allocationsHeld: scope.allocations.map(
        ({ createdBy, purpose: _purpose, notes: _notes, ...row }) => ({
          ...row,
          createdByMe: createdBy === userId,
        }),
      ),
      projects: scope.projects.map(({ notes: _notes, name: _name, ...row }) => row),
      notificationPreferences: await readRows(
        tx
          .select({
            userId: s.notificationPreferences.userId,
            emailEnabled: s.notificationPreferences.emailEnabled,
          })
          .from(s.notificationPreferences)
          .where(eq(s.notificationPreferences.userId, userId)),
        limits.maxRecords,
      ),
      notifications: outbox.map((r) => ({
        id: r.id,
        eventId: r.eventId,
        channel: r.channel,
        addressedToMe: r.recipientUserId === userId,
        ...(r.recipientUserId === userId
          ? { recipientUserId: userId, recipientAddress: profile.email }
          : {}),
        requestSnapshot:
          "requestId" in r.message
            ? (() => {
                const requestId = "requestId" in r.message ? r.message.requestId : null;
                const request = requests.find((request) => request.id === requestId);
                if (!request) return null;
                const { notes: _notes, ...snapshot } = request;
                return snapshot;
              })()
            : null,
        createdAt: r.createdAt,
        proposalId:
          "proposalId" in r.message && ownProposalIds.has(r.message.proposalId)
            ? r.message.proposalId
            : null,
        requestId:
          "requestId" in r.message && r.message.requestId && ownRequestIds.has(r.message.requestId)
            ? r.message.requestId
            : null,
      })),
      auditEvents: related.map((e) => ({
        id: e.id,
        assetId: e.assetId,
        ts: e.ts,
        kind: e.kind,
        actedByMe: e.actor === userId,
        ownReferences: ownReferences(e.payload, scope.references),
        payload: filteredPayload(e.payload, scope.references) ?? {},
      })),
      telemetry: await readRows(
        tx
          .select({
            assetId: s.assets.id,
            lastSeenAt: s.assets.lastSeenAt,
            lastSeenBy: s.assets.lastSeenBy,
            lat: s.assets.lastSeenLat,
            lon: s.assets.lastSeenLon,
          })
          .from(s.assets)
          .where(
            inArray(
              sql`lower(trim(${s.assets.lastSeenBy}))`,
              scope.identities.map((id) => id.trim().toLowerCase()),
            ),
          ),
        limits.maxRecords,
      ),
      termsAcceptances: await readRows(
        tx.select().from(s.termsAcceptances).where(eq(s.termsAcceptances.userId, userId)),
        limits.maxRecords,
      ),
      privacyRequests: await readRows(
        tx
          .select({
            id: s.privacyRequests.id,
            kind: s.privacyRequests.kind,
            status: s.privacyRequests.status,
            note: s.privacyRequests.note,
            requestedAt: s.privacyRequests.requestedAt,
            decidedAt: s.privacyRequests.decidedAt,
            reviewAt: s.privacyRequests.reviewAt,
            completedAt: s.privacyRequests.completedAt,
          })
          .from(s.privacyRequests)
          .where(eq(s.privacyRequests.userId, userId)),
        limits.maxRecords,
      ),
    };
  });

  // Never send a partial export: large cases use the existing reviewed rights
  // process. Limits are server-owned and cannot be selected by RPC inputs.
  const records =
    result.seeds.actions.reduce((count, group) => count + group.records.length, 0) +
    Object.values(result).reduce<number>(
      (count, value) => count + (Array.isArray(value) ? value.length : 0),
      0,
    );
  if (
    records > limits.maxRecords ||
    Buffer.byteLength(JSON.stringify(result, null, 2), "utf8") > limits.maxBytes
  ) {
    exportTooLarge();
  }
  return result;
}
