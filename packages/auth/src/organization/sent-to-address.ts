import { and, db, inArray, isNotNull, organizationInvitations } from "@repo/database";

const LIST_INVITATIONS_PATH = "/organization/list-invitations";
const GET_FULL_ORGANIZATION_PATH = "/organization/get-full-organization";
const CANCEL_INVITATION_PATH = "/organization/cancel-invitation";
const INVITE_MEMBER_PATH = "/organization/invite-member";

/**
 * The routes that answer an organization's managers with invitation rows. The invitee's own
 * routes, accept, reject, get-invitation and list-user-invitations, keep the address the
 * invitation now waits for.
 */
export const MANAGER_INVITATION_PATHS = [
  LIST_INVITATIONS_PATH,
  GET_FULL_ORGANIZATION_PATH,
  CANCEL_INVITATION_PATH,
  INVITE_MEMBER_PATH,
];

type Row = Record<string, unknown> & { id: string };

function isRow(value: unknown): value is Row {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { id?: unknown }).id === "string"
  );
}

/** Rows whose invitee has moved them to a new address carry the one they were sent to. */
export function withSentToAddresses(rows: unknown[], sentTo: Map<string, string>): unknown[] {
  return rows.map((row) => {
    if (!isRow(row)) return row;
    const { invitedEmail: _stored, ...rest } = row;
    const address = sentTo.get(row.id);
    return address === undefined ? rest : { ...rest, email: address };
  });
}

async function findSentToAddresses(rows: unknown[]): Promise<Map<string, string>> {
  const ids = rows.filter(isRow).map((row) => row.id);
  if (ids.length === 0) return new Map();

  const moved = await db
    .select({ id: organizationInvitations.id, invitedEmail: organizationInvitations.invitedEmail })
    .from(organizationInvitations)
    .where(
      and(
        inArray(organizationInvitations.id, ids),
        isNotNull(organizationInvitations.invitedEmail),
      ),
    );
  return new Map(
    moved.flatMap(({ id, invitedEmail }) => (invitedEmail === null ? [] : [[id, invitedEmail]])),
  );
}

async function asSent(rows: unknown[]): Promise<unknown[]> {
  return withSentToAddresses(rows, await findSentToAddresses(rows));
}

/** What a manager route answered, with each invitation row at the address it was sent to. */
export async function answerWithSentToAddresses(path: string, returned: unknown): Promise<unknown> {
  if (path === LIST_INVITATIONS_PATH) {
    return Array.isArray(returned) ? asSent(returned) : returned;
  }
  if (path === GET_FULL_ORGANIZATION_PATH) {
    if (typeof returned !== "object" || returned === null) return returned;
    const { invitations } = returned as { invitations?: unknown };
    if (!Array.isArray(invitations)) return returned;
    return { ...returned, invitations: await asSent(invitations) };
  }
  return isRow(returned) ? (await asSent([returned]))[0] : returned;
}
