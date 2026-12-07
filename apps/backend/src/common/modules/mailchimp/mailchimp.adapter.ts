import { HttpService } from "@nestjs/axios";
import { Injectable, Logger } from "@nestjs/common";
import { isAxiosError } from "axios";
import { createHash } from "crypto";

import type {
  LeftAtAddress,
  MoveOutcome,
  NewsletterStatus,
  NewsletterStatusPort,
  NewsletterWritePort,
} from "../../../newsletter/core/ports/newsletter.port";
import { getAxiosErrorMessage } from "../../utils/axios-error";
import { ErrorCodes } from "../../utils/error-codes";
import { AppError, apiErrorMapper, failure, Result, success } from "../../utils/fp-utils";
import { MailchimpConfigService } from "./config/config.service";

interface MailchimpMemberResponse {
  status?: string;
}

// Provider states intentionally collapsed to our "unsubscribed" status. Any
// value outside the known set is treated as an error rather than guessed.
const UNSUBSCRIBED_STATES = new Set(["unsubscribed", "cleaned", "transactional", "archived"]);

/** The member was written, and the classification that follows it failed. */
class ClassificationFailed extends Error {
  constructor(readonly reason: unknown) {
    super("The member was written, but its classification failed");
  }
}

@Injectable()
export class MailchimpAdapter implements NewsletterStatusPort, NewsletterWritePort {
  private readonly logger = new Logger(MailchimpAdapter.name);

  constructor(
    private readonly config: MailchimpConfigService,
    private readonly httpService: HttpService,
  ) {}

  isConfigured(): boolean {
    return this.config.isConfigured;
  }

  async subscribePending(email: string): Promise<Result<void>> {
    if (!this.config.isConfigured) {
      return this.notConfigured("subscribePending");
    }
    // Branch on current state so the anonymous footer path never regresses an
    // existing member: an already-subscribed address keeps its status and only
    // receives the Community classification, while unsubscribed/pending/absent
    // addresses (re)enter the double opt-in confirmation flow.
    const statusResult = await this.getStatus(email);
    if (statusResult.isFailure()) {
      return failure(statusResult.error);
    }
    if (statusResult.value === "subscribed") {
      try {
        await this.applyCommunityClassification(email);
        return success(undefined);
      } catch (error) {
        return this.toFailure(error, this.subscribeFailureCode(error), "subscribePending");
      }
    }

    try {
      await this.upsertMember(email, "pending");
      return success(undefined);
    } catch (error) {
      return this.toFailure(error, this.subscribeFailureCode(error), "subscribePending");
    }
  }

  async subscribeDirect(email: string): Promise<Result<NewsletterStatus>> {
    if (!this.config.isConfigured) {
      return this.notConfigured("subscribeDirect");
    }
    try {
      await this.upsertMember(email, "subscribed");
      return success("subscribed");
    } catch (error) {
      // Mailchimp refuses to directly re-subscribe an address in a compliance
      // state (e.g. a prior unsubscribe); fall back to double opt-in.
      if (this.isComplianceError(error)) {
        this.logger.warn({
          msg: "Direct subscribe rejected by compliance state, falling back to pending",
          operation: "subscribeDirect",
        });
        try {
          await this.upsertMember(email, "pending");
          return success("pending");
        } catch (fallbackError) {
          return this.toFailure(
            fallbackError,
            this.subscribeFailureCode(fallbackError),
            "subscribeDirect",
          );
        }
      }
      return this.toFailure(error, this.subscribeFailureCode(error), "subscribeDirect");
    }
  }

  async unsubscribe(email: string): Promise<Result<LeftAtAddress>> {
    if (!this.config.isConfigured) {
      return this.notConfigured("unsubscribe");
    }
    try {
      await this.httpService.axiosRef.patch(
        this.memberUrl(email),
        { status: "unsubscribed" },
        this.requestConfig(),
      );
      return success("contact");
    } catch (error) {
      // Unsubscribing an address that was never a member is a no-op success.
      if (this.isStatus(error, 404)) {
        return success("nothing");
      }
      return this.toFailure(error, ErrorCodes.MAILCHIMP_UNSUBSCRIBE_FAILED, "unsubscribe");
    }
  }

  async getStatus(email: string): Promise<Result<NewsletterStatus>> {
    if (!this.config.isConfigured) {
      return this.notConfigured("getStatus");
    }
    try {
      const response = await this.httpService.axiosRef.get<MailchimpMemberResponse>(
        this.memberUrl(email),
        this.requestConfig(),
      );
      const status = this.mapStatus(response.data.status);
      if (status === null) {
        this.logger.error({
          msg: "Unknown Mailchimp member status",
          errorCode: ErrorCodes.MAILCHIMP_STATUS_FAILED,
          operation: "getStatus",
          providerStatus: response.data.status,
        });
        return failure(
          AppError.internal(
            "Mailchimp returned an unrecognized member status",
            ErrorCodes.MAILCHIMP_STATUS_FAILED,
          ),
        );
      }
      return success(status);
    } catch (error) {
      if (this.isStatus(error, 404)) {
        return success("none");
      }
      return this.toFailure(error, ErrorCodes.MAILCHIMP_STATUS_FAILED, "getStatus");
    }
  }

  async deleteMember(email: string): Promise<Result<void>> {
    if (!this.config.isConfigured) {
      return this.notConfigured("deleteMember");
    }
    try {
      await this.httpService.axiosRef.post(
        `${this.memberUrl(email)}/actions/delete-permanent`,
        undefined,
        this.requestConfig(),
      );
      return success(undefined);
    } catch (error) {
      // Already absent counts as erased.
      if (this.isStatus(error, 404)) {
        return success(undefined);
      }
      return this.toFailure(error, ErrorCodes.MAILCHIMP_DELETE_FAILED, "deleteMember");
    }
  }

  async moveSubscription(fromEmail: string, toEmail: string): Promise<Result<MoveOutcome>> {
    // Nobody asked for this, so an environment without a newsletter is not a failure.
    if (!this.config.isConfigured) {
      return success("nothing");
    }

    const from = await this.getStatus(fromEmail);
    if (from.isFailure()) {
      return failure(from.error);
    }
    if (from.value !== "subscribed") {
      return success(from.value === "none" ? "nothing" : "contact");
    }

    const to = await this.getStatus(toEmail);
    if (to.isFailure()) {
      return failure(to.error);
    }
    if (to.value !== "none") {
      return this.unsubscribe(fromEmail);
    }

    // Keeps one contact and its consent record rather than a new signup.
    try {
      await this.httpService.axiosRef.patch(
        this.memberUrl(fromEmail),
        { email_address: toEmail },
        this.requestConfig(),
      );
      return success("moved");
    } catch (error) {
      if (this.isStatus(error, 404)) {
        return success("nothing");
      }
      return this.toFailure(error, ErrorCodes.MAILCHIMP_SUBSCRIBE_FAILED, "moveSubscription");
    }
  }

  private async upsertMember(email: string, status: "pending" | "subscribed"): Promise<void> {
    const body: Record<string, unknown> = {
      email_address: email,
      status_if_new: status,
      status,
    };

    // Groups and merge fields are set inline because Mailchimp may require the
    // classification when creating the member. Tags use their dedicated endpoint.
    if (this.config.communityKind === "group") {
      body.interests = { [this.config.communityId]: true };
    } else if (this.config.communityKind === "merge_field") {
      body.merge_fields = { [this.config.communityId]: this.config.communityName };
    }

    await this.httpService.axiosRef.put(this.memberUrl(email), body, this.requestConfig());

    if (this.config.communityKind === "tag") {
      try {
        await this.httpService.axiosRef.post(
          `${this.memberUrl(email)}/tags`,
          { tags: [{ name: this.config.communityName, status: "active" }] },
          this.requestConfig(),
        );
      } catch (error) {
        throw new ClassificationFailed(error);
      }
    }
  }

  private async applyCommunityClassification(email: string): Promise<void> {
    if (this.config.communityKind === "tag") {
      await this.httpService.axiosRef.post(
        `${this.memberUrl(email)}/tags`,
        { tags: [{ name: this.config.communityName, status: "active" }] },
        this.requestConfig(),
      );
      return;
    }

    const classification =
      this.config.communityKind === "group"
        ? { interests: { [this.config.communityId]: true } }
        : { merge_fields: { [this.config.communityId]: this.config.communityName } };

    await this.httpService.axiosRef.patch(
      this.memberUrl(email),
      classification,
      this.requestConfig(),
    );
  }

  // Returns null for unknown/malformed statuses so the caller can fail closed
  // instead of guessing a state the settings UI would render as fact.
  private mapStatus(status: string | undefined): NewsletterStatus | null {
    if (status === "subscribed" || status === "pending") {
      return status;
    }
    if (status != null && UNSUBSCRIBED_STATES.has(status)) {
      return "unsubscribed";
    }
    return null;
  }

  private memberUrl(email: string): string {
    return `${this.config.baseUrl}/lists/${this.config.audienceId}/members/${this.subscriberHash(email)}`;
  }

  private subscriberHash(email: string): string {
    return createHash("md5").update(email.trim().toLowerCase()).digest("hex");
  }

  private requestConfig() {
    return {
      auth: { username: "anystring", password: this.config.apiKey },
    };
  }

  private isStatus(error: unknown, status: number): boolean {
    return isAxiosError(error) && error.response?.status === status;
  }

  private isComplianceError(error: unknown): boolean {
    if (!isAxiosError(error)) {
      return false;
    }
    const data = error.response?.data as { title?: string; detail?: string } | undefined;
    return /compliance/i.test(`${data?.title ?? ""} ${data?.detail ?? ""}`);
  }

  // A permanently deleted ("forgotten", GDPR-erased) address is suppressed by
  // Mailchimp: every API re-add (subscribed or pending) returns 400 with a
  // "Forgotten Email Not Subscribed" title. Detect it so the failure is legible
  // instead of a generic bad request.
  private isForgottenEmailError(error: unknown): boolean {
    if (!isAxiosError(error) || error.response?.status !== 400) {
      return false;
    }
    const data = error.response.data as { title?: string; detail?: string } | undefined;
    return /forgotten email|permanently deleted|cannot be re-imported/i.test(
      `${data?.title ?? ""} ${data?.detail ?? ""}`,
    );
  }

  // Subscribe paths share one failure code, upgraded to the forgotten-email code
  // when the provider reports the address as permanently deleted.
  private subscribeFailureCode(error: unknown): ErrorCodes {
    return this.isForgottenEmailError(error)
      ? ErrorCodes.MAILCHIMP_FORGOTTEN_EMAIL
      : ErrorCodes.MAILCHIMP_SUBSCRIBE_FAILED;
  }

  private notConfigured(operation: string): Result<never> {
    this.logger.warn({
      msg: "Mailchimp is not configured; newsletter operation unavailable",
      errorCode: ErrorCodes.MAILCHIMP_NOT_CONFIGURED,
      operation,
    });
    return failure(
      AppError.internal("Newsletter is not configured", ErrorCodes.MAILCHIMP_NOT_CONFIGURED),
    );
  }

  private toFailure(error: unknown, errorCode: ErrorCodes, operation: string): Result<never> {
    const contactWritten = error instanceof ClassificationFailed;
    const cause = contactWritten ? error.reason : error;
    this.logger.error({
      msg: "Mailchimp operation failed",
      errorCode,
      operation,
      error: getAxiosErrorMessage(cause),
      ...(contactWritten ? { contactWritten } : {}),
    });
    // Preserve the operation-specific domain error code so callers/clients can
    // branch on it, while keeping the mapped HTTP status/message/details. What
    // Mailchimp answered rides along: the mapping turns a 429 into a 400, and the
    // queue retries the one and not the other, and a call that got no answer at all
    // tells the queue Mailchimp may be down. A member that was written before the
    // failure is a contact the queue has to account for.
    const mapped = apiErrorMapper(cause, "Mailchimp");
    const answered: unknown = isAxiosError(cause)
      ? { reached: cause.response !== undefined, httpStatus: cause.response?.status }
      : mapped.details;
    const details = contactWritten ? { ...(answered as object), contactWritten } : answered;
    return failure(new AppError(mapped.message, errorCode, mapped.statusCode, details));
  }
}
