import type { Transaction } from "../../../../common/transaction.server.ts";
import type { Database } from "../../../../db/client.server.ts";
import type { OpenjiiOrganizationRole } from "../../core/models/openjii-organization-role.ts";
import { administrationMessages } from "../../core/rules/administration-messages.ts";
import type { AdministrationRefusal } from "../../core/rules/administration-messages.ts";
import { configuredAuthProviders, openjiiConfig } from "../../core/rules/auth-config.server.ts";
import {
  checkOpenjiiOrganizationRole,
  checkOpenjiiSession,
} from "../adapters/openjii-session.server.ts";
import {
  currentIdentity,
  recognizedIdentities,
} from "../repositories/admission.repository.server.ts";

export { administrationMessages, type AdministrationRefusal };

const proofBrand = Symbol("administration-membership");
export const administrationProofLifetime = 5 * 60 * 1000;

export type AdministrationProof = Readonly<{
  userId: string;
  sessionId: string;
  accountId: string;
  subject: string;
  role: OpenjiiOrganizationRole;
  checkedAt: number;
}>;
export type AdministrationCheck =
  | { status: "proved"; proof: AdministrationProof }
  | { status: "refused"; reason: AdministrationRefusal; message: string };

export class AdministrationRefusedError extends Error {
  readonly reason: AdministrationRefusal;
  constructor(reason: AdministrationRefusal) {
    super(administrationMessages[reason]);
    this.reason = reason;
  }
}

// Distinct administrators observed failing the proof since the last summary.
// The summary carries only a count, never an identifier.
const observedRefusals = new Set<string>();
export function takeObservedAdministrationRefusals() {
  const count = observedRefusals.size;
  observedRefusals.clear();
  return count;
}
export function recordAdministrationRefusal(userId: string) {
  observedRefusals.add(userId);
}
export function startAdministrationRefusalSummary(
  log: (line: string) => void = console.info,
  interval = 24 * 60 * 60 * 1000,
) {
  const timer = setInterval(() => {
    log(
      JSON.stringify({
        job: "admin-membership-refusals-observed",
        admins: takeObservedAdministrationRefusals(),
      }),
    );
  }, interval);
  timer.unref();
  return () => clearInterval(timer);
}

function refused(userId: string, reason: AdministrationRefusal) {
  recordAdministrationRefusal(userId);
  return {
    status: "refused",
    reason,
    message: administrationMessages[reason],
  } as const;
}

interface Principal {
  user: { id: string };
  session: { id: string };
}

// One request's headers carry one cookie set, so repeated gates in the same
// request share an answer. Nothing is reused across requests.
const perRequest = new WeakMap<Headers, Map<string, Promise<AdministrationCheck>>>();

/** Prove live JII membership for the request's own openJII session, bound to
 * the Lab account's recognized openJII subject. Run outside any domain
 * transaction: it reads through the app pool and calls openJII. */
export function proveAdministration(
  db: Database,
  environment: Record<string, string | undefined>,
  headers: Headers,
  principal: Principal,
): Promise<AdministrationCheck> {
  const key = `${principal.user.id}:${principal.session.id}`;
  let answers = perRequest.get(headers);
  if (!answers) {
    answers = new Map();
    perRequest.set(headers, answers);
  }
  let answer = answers.get(key);
  if (!answer) {
    answer = check(db, environment, headers, principal);
    answers.set(key, answer);
  }
  return answer;
}

async function check(
  db: Database,
  environment: Record<string, string | undefined>,
  headers: Headers,
  principal: Principal,
): Promise<AdministrationCheck> {
  const userId = principal.user.id;
  if (!configuredAuthProviders(environment).includes("openjii")) return refused(userId, "disabled");
  const accounts = await recognizedIdentities(db, principal.user);
  const account = accounts?.find((row) => row.providerId === "openjii");
  if (!account) return refused(userId, "unconnected");
  if (!(await currentIdentity(db, environment, principal.user, principal.session)))
    return refused(userId, "signed-out");
  const checkedAt = Date.now();
  const config = openjiiConfig(environment);
  const session = await checkOpenjiiSession(config, headers);
  if (session.status === "unavailable") return refused(userId, "unavailable");
  if (session.status !== "valid" || session.user.id !== account.accountId)
    return refused(userId, "signed-out");
  const membership = await checkOpenjiiOrganizationRole(config, headers, config.adminOrgId);
  if (membership.status === "unavailable") return refused(userId, "unavailable");
  if (membership.status !== "member") return refused(userId, "nonmember");
  return {
    status: "proved",
    proof: Object.freeze({
      [proofBrand]: true as const,
      userId,
      sessionId: principal.session.id,
      accountId: account.id,
      subject: account.accountId,
      role: membership.role,
      checkedAt,
    }),
  };
}

export async function requireAdministration(
  db: Database,
  environment: Record<string, string | undefined>,
  headers: Headers,
  principal: Principal,
) {
  const result = await proveAdministration(db, environment, headers, principal);
  if (result.status === "refused") throw new AdministrationRefusedError(result.reason);
  return result.proof;
}

/** Recheck a proof under the caller's lock with local reads only. A queued
 * command cannot use an old proof, another session, or a removed identity. */
export async function holdsAdministration(
  tx: Transaction,
  environment: Record<string, string | undefined>,
  proof: AdministrationProof | undefined,
  actor: { id: string },
  session: { id: string },
) {
  if (
    !proof ||
    !(proof as AdministrationProof & { [proofBrand]?: true })[proofBrand] ||
    proof.userId !== actor.id ||
    proof.sessionId !== session.id ||
    Date.now() - proof.checkedAt >= administrationProofLifetime ||
    Date.now() < proof.checkedAt ||
    !configuredAuthProviders(environment).includes("openjii")
  )
    return false;
  const accounts = await recognizedIdentities(tx, actor);
  return (
    !!accounts?.some(
      (account) =>
        account.id === proof.accountId &&
        account.providerId === "openjii" &&
        account.accountId === proof.subject,
    ) && !!(await currentIdentity(tx, environment, actor, session))
  );
}
