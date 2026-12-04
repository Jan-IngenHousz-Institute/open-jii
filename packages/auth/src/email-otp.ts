import { BASE_ERROR_CODES } from "better-auth";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { generateRandomString, symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { emailOTP } from "better-auth/plugins";
import { z } from "zod";

import { PlayReviewAccount } from "./play-review-account.ts";

const OTP_LENGTH = 6;
const SIGN_IN_PATH = "/sign-in/email-otp";
const REQUEST_EMAIL_CHANGE_PATH = "/email-otp/request-email-change";
const CONFIRM_EMAIL_CHANGE_PATH = "/email-otp/change-email";
const EMAIL_CHANGE_PATHS = [REQUEST_EMAIL_CHANGE_PATH, CONFIRM_EMAIL_CHANGE_PATH];
// The library's codes, the stand-in and the record of who a code was issued to.
const CODE_LIFETIME_SECONDS = 300;
// Generated codes are digits only, so this is never one.
const NO_CODE = "-";

// Each of these leaves the review account a way in that a new code does not close: a passkey, an
// API key, a linked GitHub or ORCID account, or the account moved to an address someone else reads.
const NEW_SIGN_IN_METHOD_PATHS = [
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/api-key/create",
  "/link-social",
  "/change-email",
  "/email-otp/request-email-change",
  "/email-otp/change-email",
];

/** What the auth server logs about the review account. The backend's metric filter matches these. */
export const PLAY_REVIEW_LOG_LINES = {
  signInSucceeded: "Play review sign-in succeeded",
  signInFailed: "Play review sign-in failed",
  signInRefused: "Play review sign-in refused",
  newSignInMethodRefused: "Play review account refused a new sign-in method",
};

/** Logged when a code email fails to send. The backend's metric filter counts it. */
export const SIGN_IN_EMAIL_FAILED_LOG_LINE = "Sign-in code email failed";

const zSignInBody = z.object({ email: z.string(), otp: z.string() });
const zEmailChangeRequestBody = z.object({ newEmail: z.string() });
const zEmailChangeConfirmBody = z.object({ newEmail: z.string(), otp: z.string() });

/**
 * The library keys a change-email code by both addresses joined with a hyphen, which two
 * accounts can share. This record keys it by the account it was issued to instead.
 */
const issuedCodeIdentifier = (userId: string, newEmail: string) =>
  `openjii-change-email-code-${userId}-${newEmail.toLowerCase()}`;

// Nodemailer names the failure in `code`, such as EAUTH or ECONNECTION; its message can quote the
// recipient, so only the code is logged.
function sendFailureCode(error: unknown): string {
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    return error.code;
  }

  return error instanceof Error ? error.name : "unknown";
}

const isAddress = (value: string) => z.email().safeParse(value).success;

interface OTPMessage {
  email: string;
  otp: string;
  type: "sign-in" | "email-verification" | "forget-password" | "change-email";
}

interface OpenJiiEmailOTPOptions {
  playReview: { email: string | undefined; otp: string | undefined };
  sendEmail: (message: OTPMessage) => Promise<void>;
}

/**
 * Email OTP sign-in as openJII configures it, Google Play review account included. Built here
 * rather than inline in the auth instance so tests drive the same generate and send path through a
 * real Better Auth instance.
 */
export function openJiiEmailOTP({ playReview, sendEmail }: OpenJiiEmailOTPOptions) {
  const playReviewAccount = PlayReviewAccount.fromSettings({
    ...playReview,
    otpLength: OTP_LENGTH,
  });

  // Before hooks see the body unvalidated, so a body that would fail validation counts as nothing.
  function isReviewSignInBody(body: unknown): boolean {
    const parsed = zSignInBody.safeParse(body);
    return parsed.success && !!playReviewAccount?.isReviewAddress(parsed.data.email);
  }

  const plugin = emailOTP({
    otpLength: OTP_LENGTH,
    expiresIn: CODE_LIFETIME_SECONDS,
    changeEmail: { enabled: true },
    // Not hashed: a six-digit code is recovered from its hash by trying all of them.
    storeOTP: "encrypted",
    generateOTP: (request) => playReviewAccount?.generateOTP(request),
    async sendVerificationOTP(request, ctx) {
      if (playReviewAccount?.isReviewSignIn(request)) {
        ctx?.context.logger.info("Issued the Play review sign-in code without sending an email");
        return;
      }

      // Not rethrown: every route that sends a code answers success whether or not it went,
      // and the library would log the error itself, recipient and all.
      const send = async () => {
        try {
          await sendEmail(request);
        } catch (error) {
          ctx?.context.logger.error(SIGN_IN_EMAIL_FAILED_LOG_LINE, {
            type: request.type,
            code: sendFailureCode(error),
          });
        }
      };

      const sessionUser = ctx?.context.session?.user;
      if (request.type === "change-email" && ctx && sessionUser) {
        const identifier = issuedCodeIdentifier(sessionUser.id, request.email);
        await ctx.context.internalAdapter.deleteVerificationByIdentifier(identifier);
        await ctx.context.internalAdapter.createVerificationValue({
          identifier,
          value: await symmetricEncrypt({ key: ctx.context.secretConfig, data: request.otp }),
          expiresAt: new Date(Date.now() + CODE_LIFETIME_SECONDS * 1000),
        });
      }

      // An account with an address is not kept waiting, so a free address answers no later
      // than one another account holds. Registration's send is awaited.
      const sessionEmail = sessionUser?.email;
      if (request.type === "change-email" && sessionEmail && isAddress(sessionEmail)) {
        void send();
        return;
      }

      await send();
    },
  });

  // Checks a code without using it up. Neither app calls it, so it would only be a second way to
  // guess the review code.
  const { checkVerificationOTP: _checkVerificationOTP, ...endpoints } = plugin.endpoints;

  // Read through the shared shape, so hooks a later version declares are carried, not dropped.
  const declaredHooks: BetterAuthPlugin["hooks"] = plugin.hooks;

  const isSignInPath = (context: { path?: string }) => context.path === SIGN_IN_PATH;
  const isNewSignInMethodPath = (context: { path?: string }) =>
    !!context.path && NEW_SIGN_IN_METHOD_PATHS.includes(context.path);
  const isEmailChangePath = (context: { path?: string }) =>
    !!context.path && EMAIL_CHANGE_PATHS.includes(context.path);
  const isEmailChangeRequestPath = (context: { path?: string }) =>
    context.path === REQUEST_EMAIL_CHANGE_PATH;
  const isEmailChangeConfirmPath = (context: { path?: string }) =>
    context.path === CONFIRM_EMAIL_CHANGE_PATH;

  // A refusal thrown here skips the after hooks, so it logs itself. No line names the address.
  const capReviewSignIn = createAuthMiddleware((ctx) => {
    if (!playReviewAccount || !isReviewSignInBody(ctx.body)) {
      return Promise.resolve();
    }

    const isWithinCap = playReviewAccount.recordSignInAttempt();
    if (!isWithinCap) {
      ctx.context.logger.warn(PLAY_REVIEW_LOG_LINES.signInRefused, { reason: "daily cap" });
      throw new APIError("TOO_MANY_REQUESTS", { message: "Too many sign-in attempts" });
    }

    return Promise.resolve();
  });

  const refuseNewSignInMethod = createAuthMiddleware(async (ctx) => {
    if (!playReviewAccount) {
      return;
    }

    const session = await getSessionFromCtx(ctx);
    const isReviewSession = !!session && playReviewAccount.isReviewAddress(session.user.email);
    if (isReviewSession) {
      ctx.context.logger.warn(PLAY_REVIEW_LOG_LINES.newSignInMethodRefused, { path: ctx.path });
      throw new APIError("FORBIDDEN", { message: "This account cannot add sign-in methods" });
    }
  });

  // An account whose email is not an address, an ORCID sign-up whose email is private, gets one
  // here during registration, and is told when the address is taken. An account with an address
  // needs a fresh session, as for linking a provider. The user is read from the database, because
  // the session's cached copy can be a day old, and `registered` is not consulted: a signed-in
  // client can set it through /update-user. No line names the address.
  const gateEmailChange = createAuthMiddleware(async (ctx) => {
    const session = await getSessionFromCtx(ctx);
    if (!session) {
      return;
    }

    const user = await ctx.context.internalAdapter.findUserById(session.user.id);
    if (!user) {
      return;
    }

    if (z.email().safeParse(user.email).success) {
      const { freshAge } = ctx.context.sessionConfig;
      const age = Date.now() - new Date(session.session.createdAt).getTime();
      if (freshAge !== 0 && age >= freshAge * 1000) {
        throw APIError.from("FORBIDDEN", BASE_ERROR_CODES.SESSION_NOT_FRESH);
      }
      return;
    }

    // The library answers an address someone else holds with a success and sends nothing.
    const parsed = zEmailChangeRequestBody.safeParse(ctx.body);
    if (ctx.path !== REQUEST_EMAIL_CHANGE_PATH || !parsed.success) {
      return;
    }

    const holder = await ctx.context.internalAdapter.findUserByEmail(parsed.data.newEmail);
    if (holder && holder.user.id !== user.id) {
      throw new APIError("BAD_REQUEST", {
        message: "This email is already associated with another account",
      });
    }
  });

  // A code that was not issued to this account for this address is swapped for one that never
  // matches, so the library refuses it as a wrong code and counts the attempt.
  const bindCodeToAccount = createAuthMiddleware(async (ctx) => {
    const parsed = zEmailChangeConfirmBody.safeParse(ctx.body);
    if (!parsed.success) {
      return;
    }

    const session = await getSessionFromCtx(ctx);
    if (!session) {
      return;
    }

    // Read past `findVerificationValue`, which deletes every expired row as it reads, the
    // library's own expired code among them, and so turns "expired" into "not right".
    const issued = await ctx.context.adapter.findOne<{ value: string; expiresAt: Date }>({
      model: "verification",
      where: [
        { field: "identifier", value: issuedCodeIdentifier(session.user.id, parsed.data.newEmail) },
      ],
    });
    const isIssued =
      !!issued &&
      issued.expiresAt > new Date() &&
      (await symmetricDecrypt({ key: ctx.context.secretConfig, data: issued.value })) ===
        parsed.data.otp;
    if (isIssued) {
      return;
    }

    return { context: { body: { ...parsed.data, otp: NO_CODE } } };
  });

  // For an address another account holds the library answers success, sends nothing and deletes
  // its code, so wrong codes would never run out. A code nobody is sent stands in, built as
  // requestEmailChangeEmailOTP in better-auth's plugins/email-otp/routes.mjs builds its own.
  const standInForTakenAddress = createAuthMiddleware(async (ctx) => {
    const parsed = zEmailChangeRequestBody.safeParse(ctx.body);
    if (isAPIError(ctx.context.returned) || !parsed.success) {
      return;
    }

    // The session the route's middleware loaded, which the library keyed its own code by.
    const session = ctx.context.session;
    if (!session || !isAddress(session.user.email)) {
      return;
    }

    const newEmail = parsed.data.newEmail.toLowerCase();
    const holder = await ctx.context.internalAdapter.findUserByEmail(newEmail);
    if (!holder || holder.user.id === session.user.id) {
      return;
    }

    const secret = await symmetricEncrypt({
      key: ctx.context.secretConfig,
      data: generateRandomString(32),
    });
    await ctx.context.internalAdapter.createVerificationValue({
      identifier: `change-email-otp-${session.user.email.toLowerCase()}-${newEmail}`,
      value: `${secret}:0`,
      expiresAt: new Date(Date.now() + CODE_LIFETIME_SECONDS * 1000),
    });
  });

  const logReviewSignIn = createAuthMiddleware((ctx) => {
    if (!isReviewSignInBody(ctx.body)) {
      return Promise.resolve();
    }

    const { returned } = ctx.context;
    if (isAPIError(returned)) {
      ctx.context.logger.warn(PLAY_REVIEW_LOG_LINES.signInFailed, { reason: returned.body?.code });
    } else {
      ctx.context.logger.info(PLAY_REVIEW_LOG_LINES.signInSucceeded);
    }

    return Promise.resolve();
  });

  return {
    ...plugin,
    endpoints,
    hooks: {
      ...declaredHooks,
      before: [
        ...(declaredHooks.before ?? []),
        { matcher: isSignInPath, handler: capReviewSignIn },
        { matcher: isNewSignInMethodPath, handler: refuseNewSignInMethod },
        { matcher: isEmailChangePath, handler: gateEmailChange },
        { matcher: isEmailChangeConfirmPath, handler: bindCodeToAccount },
      ],
      after: [
        ...(declaredHooks.after ?? []),
        { matcher: isSignInPath, handler: logReviewSignIn },
        { matcher: isEmailChangeRequestPath, handler: standInForTakenAddress },
      ],
    },
  };
}
