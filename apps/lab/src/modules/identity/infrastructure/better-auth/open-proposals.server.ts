import { and, eq, gt } from "drizzle-orm";

import type { Actor } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import * as s from "../../../../db/schema.ts";
import { requireApproved } from "../../core/rules/auth-policy.ts";
import { openAccessEnabled } from "../../core/rules/open-access.server.ts";
import {
  currentIdentity,
  recognizedIdentities,
} from "../repositories/admission.repository.server.ts";
import { requireTerms } from "../repositories/terms.repository.server.ts";

interface Principal {
  user: { id: string };
  session: { id: string };
}
interface Grant {
  sessionId: string;
  accountId: string;
  issuedAt: number;
}
const grants = new WeakMap<Actor, Grant>();
const requestActors = new WeakMap<Principal, Actor>();

export function isOpenProposalActor(actor: Actor) {
  return grants.has(actor);
}

async function requireOpenIdentity(
  db: Pick<Database, "select">,
  principal: Principal,
  environment: Record<string, string | undefined>,
) {
  const [user] = await db.select().from(s.user).where(eq(s.user.id, principal.user.id));
  const [session] = await db
    .select()
    .from(s.session)
    .where(
      and(
        eq(s.session.id, principal.session.id),
        eq(s.session.userId, principal.user.id),
        gt(s.session.expiresAt, new Date()),
      ),
    );
  if (user && ["rejected", "revoked"].includes(user.accessStatus))
    throw new Error("Proposal access has been removed. Contact the equipment team");
  if (
    !openAccessEnabled(environment) ||
    !user ||
    user.banned ||
    !user.emailVerified ||
    user.accessStatus !== "pending" ||
    !session ||
    session.impersonatedBy ||
    !(await currentIdentity(db, environment, user, session))
  )
    throw new Error("A verified openJII account is required to use proposals");
  const accounts = await recognizedIdentities(db, user);
  const openjii = accounts?.find((account) => account.providerId === "openjii");
  if (!openjii)
    throw new Error("Connect your openJII account to use proposals, or request register access");
  await requireTerms(db, user.id, environment);
  return { user, openjii };
}

export async function createOpenProposalActor(
  db: Database,
  principal: Principal,
  environment: Record<string, string | undefined> = process.env,
): Promise<Actor> {
  const prior = requestActors.get(principal);
  if (prior) return prior;
  const { user, openjii } = await requireOpenIdentity(db, principal, environment);
  const actor: Actor = Object.freeze({ id: user.id, role: "user" });
  grants.set(actor, {
    sessionId: principal.session.id,
    accountId: openjii.id,
    issuedAt: Date.now(),
  });
  requestActors.set(principal, actor);
  return actor;
}

export async function recheckOpenProposalActor(
  db: Pick<Database, "select">,
  actor: Actor,
  environment: Record<string, string | undefined> = process.env,
) {
  const grant = grants.get(actor);
  if (!grant) requireApproved("pending");
  if (!grant || Date.now() < grant.issuedAt || Date.now() - grant.issuedAt >= 5 * 60 * 1000)
    throw new Error("Proposal access expired. Please retry");
  const { user, openjii } = await requireOpenIdentity(
    db,
    {
      user: { id: actor.id },
      session: { id: grant.sessionId },
    },
    environment,
  );
  if (openjii.id !== grant.accountId) throw new Error("Proposal access expired. Please retry");
  return user;
}
