import type { Result } from "../../../common/utils/fp-utils";

/** Injection token for reading a subscription. */
export const NEWSLETTER_STATUS_PORT = Symbol("NEWSLETTER_STATUS_PORT");

/** Injection token for changing one. Only the newsletter queue is given it. */
export const NEWSLETTER_WRITE_PORT = Symbol("NEWSLETTER_WRITE_PORT");

/**
 * Live subscription status of an address in the newsletter provider.
 * `none` means the address is not a member at all.
 */
export type NewsletterStatus = "subscribed" | "pending" | "unsubscribed" | "none";

/** Whether a contact is still at an address after a call, in whatever status. */
export type LeftAtAddress = "contact" | "nothing";

/** What a move left at the old address, or that the rename landed on the new one. */
export type MoveOutcome = LeftAtAddress | "moved";

/** Reads a subscription. Mailchimp is the source of truth for it. */
export interface NewsletterStatusPort {
  /** Whether this environment has a newsletter at all. */
  isConfigured(): boolean;

  /**
   * Reads the live subscription status of the given address.
   */
  getStatus(email: string): Promise<Result<NewsletterStatus>>;
}

/**
 * Changes a subscription. Every call goes through the newsletter queue, which runs the writes on
 * an address one at a time and in the order they were asked for.
 */
export interface NewsletterWritePort {
  /**
   * Double opt-in path (anonymous footer). Upserts the member as `pending` so
   * the provider sends a confirmation email, and applies the Community group/tag.
   */
  subscribePending(email: string): Promise<Result<void>>;

  /**
   * Direct subscribe (authenticated surfaces, email already verified). Upserts
   * the member as `subscribed`; falls back to `pending` when the provider
   * rejects the direct subscribe due to a compliance state. Returns the
   * resulting status.
   */
  subscribeDirect(email: string): Promise<Result<NewsletterStatus>>;

  /**
   * Sets the member to `unsubscribed` (the member is kept, per the provider's
   * compliance model). Says whether there was a member to keep.
   */
  unsubscribe(email: string): Promise<Result<LeftAtAddress>>;

  /**
   * Permanently deletes the member (GDPR erasure).
   */
  deleteMember(email: string): Promise<Result<void>>;

  /**
   * Carries a subscription to an account's new address. Only a subscribed old address
   * moves: in place when the new address is not a member, otherwise by unsubscribing the
   * old one and leaving the new one's status as it is. An old address with no member by
   * the time of the rename has nothing to move, so running a move twice is safe. Not
   * configured is a success. Says whether a contact is still at the old address, or that the
   * rename landed, which it does only when the new address had no member.
   */
  moveSubscription(fromEmail: string, toEmail: string): Promise<Result<MoveOutcome>>;
}
