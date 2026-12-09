import { z } from "zod";

import type { newsletterOperations } from "@repo/database";

/**
 * `move` carries a subscription to an account's new address, `subscribe` and `unsubscribe` are
 * the newsletter switch, `subscribe_pending` is the public sign-up form, and `erase` is an
 * account's deletion.
 */
export const OPERATION_KINDS = [
  "move",
  "subscribe",
  "subscribe_pending",
  "unsubscribe",
  "erase",
] as const;

export type OperationKind = (typeof OPERATION_KINDS)[number];

/** The column is text, so a row read back is narrowed here rather than trusted. */
export const zOperationKind = z.enum(OPERATION_KINDS);

/**
 * `done` is a finished subscribe kept for the request that reads what was accepted; a row that
 * finished otherwise is deleted. `failed` is one given up on. `owed` is a move or a cleanup that
 * finished but left the account's contact at its old address: it never runs, and only says the
 * account owes that address an erasure at deletion.
 */
export const OPERATION_STATUSES = ["pending", "done", "failed", "owed"] as const;

export type OperationStatus = (typeof OPERATION_STATUSES)[number];

export const zOperationStatus = z.enum(OPERATION_STATUSES);

export type NewsletterOperationRow = Omit<
  typeof newsletterOperations.$inferSelect,
  "kind" | "status"
> & {
  kind: OperationKind;
  status: OperationStatus;
};

/**
 * A claimed row with what running it needs. `claimedAt` is what every later write on it is
 * fenced against, so it is non-null here. `early` is a row a request took before it was due,
 * whose failure must not spend one of its tries.
 */
export type ClaimedOperation = Pick<
  NewsletterOperationRow,
  "id" | "seq" | "kind" | "userId" | "address" | "toAddress" | "attempts" | "abandoned"
> & { claimedAt: Date; early: boolean };

/** What a later write has to still hold for it to land: a row, and the claim on it. */
export type OperationClaim = Pick<ClaimedOperation, "id" | "claimedAt">;

export type OperationState = Pick<NewsletterOperationRow, "status" | "result" | "lastError">;

/** A request's choice for the account's current address, and the cleanup of its old ones. */
export interface WrittenChoice {
  choiceId: string;
  cleanupIds: string[];
}
