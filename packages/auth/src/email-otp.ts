import { BASE_ERROR_CODES } from "better-auth";
import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { generateRandomString, symmetricEncrypt } from "better-auth/crypto";
import { emailOTP } from "better-auth/plugins";
import { z } from "zod";

import { PlayReviewAccount } from "./play-review-account";

const OTP_LENGTH = 6;
const SIGN_IN_PATH = "/sign-in/email-otp";
const REQUEST_EMAIL_CHANGE_PATH = "/email-otp/request-email-change";
const EMAIL_CHANGE_PATHS = [REQUEST_EMAIL_CHANGE_PATH, "/email-otp/change-email"];
// emailOTP's default `expiresIn`, which openJII does not set.
const CODE_LIFETIME_SECONDS = 300;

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

// Nodemailer names the failure in `code`, such as EAUTH or ECONNECTION; its message can quote the
// recipient, so only the code is logged.
function sendFailureCode(error: unknown): string {
  if (error instanceof Error && "code" in error && typeof error.code === "string") {
    return error.code;
  }

  return error instanceof Error ? error.name : "unknown";
}

/** The signed-in user as stored, when their email is an address. */
async function signedInUserWithAddress(ctx: GenericEndpointContext) {
  const session = await getSessionFromCtx(ctx);
  const user = session && (await ctx.context.internalAdapter.findUserById(session.user.id));
  return user && z.email().safeParse(user.email).success ? user : null;
}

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
    changeEmail: { enabled: true },
    // Not hashed: a six-digit code is recovered from its hash by trying all of them.
    storeOTP: "encrypted",
    generateOTP: (request) => playReviewAccount?.generateOTP(request),
    async sendVerificationOTP(request, ctx) {
      if (playReviewAccount?.isReviewSignIn(request)) {
        ctx?.context.logger.info("Issued the Play review sign-in code without sending an email");
        return;
      }

      const send = async () => {
        try {
          await sendEmail(request);
        } catch (error) {
          ctx?.context.logger.error(SIGN_IN_EMAIL_FAILED_LOG_LINE, {
            type: request.type,
            code: sendFailureCode(error),
          });
          throw error;
        }
      };

      // An account with an address is not kept waiting, so a free address answers no later
      // than one another account holds. Registration's send is awaited.
      if (request.type === "change-email" && ctx && (await signedInUserWithAddress(ctx))) {
        send().catch(() => undefined);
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

  // For an address another account holds the library answers success, sends nothing and deletes
  // its code, so wrong codes would never run out. A code nobody is sent stands in, built as
  // requestEmailChangeEmailOTP in better-auth's plugins/email-otp/routes.mjs builds its own.
  const standInForTakenAddress = createAuthMiddleware(async (ctx) => {
    const parsed = zEmailChangeRequestBody.safeParse(ctx.body);
    if (isAPIError(ctx.context.returned) || !parsed.success) {
      return;
    }

    const user = await signedInUserWithAddress(ctx);
    if (!user) {
      return;
    }

    const newEmail = parsed.data.newEmail.toLowerCase();
    const holder = await ctx.context.internalAdapter.findUserByEmail(newEmail);
    if (!holder || holder.user.id === user.id) {
      return;
    }

    const secret = await symmetricEncrypt({
      key: ctx.context.secretConfig,
      data: generateRandomString(32),
    });
    await ctx.context.internalAdapter.createVerificationValue({
      identifier: `change-email-otp-${user.email.toLowerCase()}-${newEmail}`,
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
      ],
      after: [
        ...(declaredHooks.after ?? []),
        { matcher: isSignInPath, handler: logReviewSignIn },
        { matcher: isEmailChangeRequestPath, handler: standInForTakenAddress },
      ],
    },
  };
}
