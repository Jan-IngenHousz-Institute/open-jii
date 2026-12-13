import { eq, or, sql } from "drizzle-orm";
import { z } from "zod";

import type { Transaction } from "../../../../../common/transaction.server.ts";
import type { Database } from "../../../../../db/client.server.ts";
import * as s from "../../../../../db/schema.ts";
import { filteredPayload } from "../../../infrastructure/repositories/personal-data.repository.server.ts";
import {
  assertPrivacyAdministrator,
  boundedPrivacyTransaction,
} from "../../services/privacy-administrator.server.ts";

const MAX_RECORDS = 1000,
  MAX_BYTES = 1024 * 1024;
export const personExportInput = z
  .object({ personId: z.uuid(), verified: z.literal(true) })
  .strict();
export async function nonAccountPerson(tx: Transaction, personId: string) {
  z.uuid().parse(personId);
  const [person] = await tx.select().from(s.people).where(eq(s.people.id, personId)).for("update");
  if (!person) throw new Error("Person was not found");
  if (person.userId) throw new Error("Person is linked to an account; use account rights review");
  const collisions = await tx
    .select({ id: s.user.id })
    .from(s.user)
    .where(
      or(
        person.email ? sql`lower(${s.user.email})=${person.email.toLowerCase()}` : undefined,
        person.openjiiUserId
          ? sql`lower(${s.user.openjiiUserId})=${person.openjiiUserId.toLowerCase()}`
          : undefined,
        person.openjiiUserId
          ? sql`exists(select 1 from account a where a.user_id=${s.user.id} and a.provider_id='openjii' and lower(a.account_id)=${person.openjiiUserId.toLowerCase()})`
          : undefined,
        // If both identifiers are absent, no account can be reliably matched here.
        !person.email && !person.openjiiUserId ? sql`false` : undefined,
      ),
    )
    .limit(1);
  if (collisions.length)
    throw new Error("Person has conflicting account evidence; manual rights review required");
  return person;
}
/** Reviewed operator copy, not an automatically deliverable or exhaustive Article 15 response. */
export function exportNonAccountPerson(db: Database, operatorId: string, personId: string) {
  return boundedPrivacyTransaction(db, async (tx) => {
    await assertPrivacyAdministrator(tx, operatorId);
    const person = await nonAccountPerson(tx, personId);
    const requests = await tx
      .select({
        id: s.requests.id,
        typeId: s.requests.typeId,
        quantity: s.requests.quantity,
        startsAt: s.requests.startsAt,
        endsAt: s.requests.endsAt,
        status: s.requests.status,
      })
      .from(s.requests)
      .where(eq(s.requests.requesterPersonId, personId))
      .limit(MAX_RECORDS + 1);
    const allocations = await tx
      .select({
        id: s.allocations.id,
        assetId: s.allocations.assetId,
        startsAt: s.allocations.startsAt,
        expectedEndAt: s.allocations.expectedEndAt,
        endedAt: s.allocations.endedAt,
        status: s.allocations.status,
      })
      .from(s.allocations)
      .where(eq(s.allocations.personId, personId))
      .limit(MAX_RECORDS + 1);
    const projects = await tx
      .select({
        id: s.projects.id,
        startsOn: s.projects.startsOn,
        endsOn: s.projects.endsOn,
      })
      .from(s.projects)
      .where(eq(s.projects.piPersonId, personId))
      .limit(MAX_RECORDS + 1);
    const references = new Set([
      personId,
      ...requests.map((r) => r.id),
      ...allocations.map((r) => r.id),
      ...projects.map((r) => r.id),
    ]);
    const events = await tx
      .select({
        id: s.events.id,
        ts: s.events.ts,
        assetId: s.events.assetId,
        kind: s.events.kind,
        payload: s.events.payload,
      })
      .from(s.events)
      .where(
        sql`jsonb_path_query_array(${s.events.payload}, '$.** ? (@.type() == "string")') ?| ARRAY[${sql.join(
          [...references].map((ref) => sql`${ref}`),
          sql`, `,
        )}]::text[]`,
      )
      .limit(MAX_RECORDS + 1);
    if (1 + requests.length + allocations.length + projects.length + events.length > MAX_RECORDS)
      throw new Error("Person export exceeds reviewed delivery limit");
    const result = {
      version: 1,
      person,
      requests,
      allocations,
      projects,
      events: events.map((event) => ({
        ...event,
        kind: /^[a-z_]+$/.test(event.kind) ? event.kind : "other",
        payload: filteredPayload(event.payload, references) ?? {},
      })),
      exclusions: [
        "shared_text_and_external_records_require_manual_review",
        "provider_credentials_and_other_subjects_omitted",
        "seed_and_telemetry_identity_matches_require_manual_review",
      ],
    };
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > MAX_BYTES)
      throw new Error("Person export exceeds reviewed delivery limit");
    await tx.insert(s.events).values({
      actor: operatorId,
      kind: "privacy_person_exported",
      payload: {
        personId,
        people: 1,
        requests: requests.length,
        allocations: allocations.length,
        projects: projects.length,
        events: events.length,
      },
    });
    return result;
  });
}
