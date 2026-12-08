import { Logger } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { TestingModule } from "@nestjs/testing";
import type { AuthHookContext } from "@thallesp/nestjs-better-auth";
import { APIError } from "better-auth/api";
import type { MockInstance } from "vitest";

import { success, failure, AppError } from "../../../common/utils/fp-utils";
import { ExperimentDataOutboxWorker } from "../../../experiments/application/services/experiment-data-outbox.worker";
import { ExperimentDataOutboxRepository } from "../../../experiments/core/repositories/experiment-data-outbox.repository";
import type { AcceptPendingInvitationsUseCase } from "../../application/use-cases/accept-pending-invitations/accept-pending-invitations";
import type { CarryEmailChangeUseCase } from "../../application/use-cases/carry-email-change/carry-email-change";
import type { NotifyPendingOrganizationInvitationsUseCase } from "../../application/use-cases/notify-pending-organization-invitations/notify-pending-organization-invitations";
import { ReactivateProfileUseCase } from "../../application/use-cases/reactivate-profile/reactivate-profile";
import { UserRepository } from "../../core/repositories/user.repository";
import { UserAuthHook } from "./user-auth.hook";

function createMockContext(
  overrides: {
    userId?: string | null;
    email?: string | null;
    registered?: boolean;
  } = {},
): AuthHookContext {
  return {
    context: {
      newSession: {
        user: {
          id: "userId" in overrides ? overrides.userId : "user-123",
          email: "email" in overrides ? overrides.email : "test@example.com",
          registered: overrides.registered ?? false,
        },
      },
    },
  } as unknown as AuthHookContext;
}

describe("UserAuthHook", () => {
  let hook: UserAuthHook;
  let mockUseCase: { execute: ReturnType<typeof vi.fn> };
  let mockNotifyUseCase: { execute: ReturnType<typeof vi.fn> };
  let mockCarryUseCase: { execute: ReturnType<typeof vi.fn> };
  let reactivateProfile: MockInstance<ReactivateProfileUseCase["execute"]>;

  beforeEach(async () => {
    mockUseCase = {
      execute: vi.fn().mockResolvedValue(success(0)),
    };
    mockNotifyUseCase = {
      execute: vi.fn().mockResolvedValue(success(0)),
    };
    mockCarryUseCase = {
      execute: vi.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReactivateProfileUseCase,
        { provide: UserRepository, useValue: {} },
        { provide: ExperimentDataOutboxRepository, useValue: {} },
        { provide: ExperimentDataOutboxWorker, useValue: {} },
      ],
    }).compile();
    const reactivateProfileUseCase = module.get(ReactivateProfileUseCase);
    reactivateProfile = vi
      .spyOn(reactivateProfileUseCase, "execute")
      .mockResolvedValue(success(false));

    hook = new UserAuthHook(
      mockUseCase as unknown as AcceptPendingInvitationsUseCase,
      mockNotifyUseCase as unknown as NotifyPendingOrganizationInvitationsUseCase,
      reactivateProfileUseCase,
      mockCarryUseCase as unknown as CarryEmailChangeUseCase,
    );
  });

  describe("handleEmailSignIn", () => {
    it("should call acceptInvitationsForNewUser", async () => {
      const ctx = createMockContext();

      await hook.handleEmailSignIn(ctx);

      expect(mockUseCase.execute).toHaveBeenCalledWith("user-123", "test@example.com");
    });
  });

  describe("handleEmailOtpSignIn", () => {
    it("should call acceptInvitationsForNewUser", async () => {
      const ctx = createMockContext();

      await hook.handleEmailOtpSignIn(ctx);

      expect(mockUseCase.execute).toHaveBeenCalledWith("user-123", "test@example.com");
    });
  });

  describe("handleSocialSignIn", () => {
    it("should call acceptInvitationsForNewUser", async () => {
      const ctx = createMockContext();

      await hook.handleSocialSignIn(ctx);

      expect(mockUseCase.execute).toHaveBeenCalledWith("user-123", "test@example.com");
    });
  });

  describe("handleOtpVerify", () => {
    it("should call acceptInvitationsForNewUser", async () => {
      const ctx = createMockContext();

      await hook.handleOtpVerify(ctx);

      expect(mockUseCase.execute).toHaveBeenCalledWith("user-123", "test@example.com");
    });
  });

  describe("handleEmailChange", () => {
    const USER_ID = "owner-1";
    const OLD_EMAIL = "amara@knust.edu.gh";
    const NEW_EMAIL = "amara@wur.nl";

    /** What the change route leaves for its after hooks: the session before it, the one after. */
    function changed(
      previous: string | undefined,
      next: string | undefined,
      returned: unknown = { status: true },
    ) {
      return {
        context: {
          returned,
          session: previous === undefined ? null : { user: { id: USER_ID, email: previous } },
          newSession: next === undefined ? null : { user: { id: USER_ID, email: next } },
        },
      } as unknown as AuthHookContext;
    }

    it("carries the change over before it accepts and announces what waits for the new address", async () => {
      let finishCarry: () => void = () => undefined;
      mockCarryUseCase.execute.mockReturnValue(
        new Promise<void>((resolve) => {
          finishCarry = resolve;
        }),
      );

      const handled = hook.handleEmailChange(changed(OLD_EMAIL, NEW_EMAIL));
      await vi.waitFor(() => expect(mockCarryUseCase.execute).toHaveBeenCalled());
      expect(mockUseCase.execute).not.toHaveBeenCalled();
      finishCarry();
      await handled;

      const [accepted] = mockUseCase.execute.mock.invocationCallOrder;
      const [announced] = mockNotifyUseCase.execute.mock.invocationCallOrder;
      expect(accepted).toBeLessThan(announced);
      expect(mockCarryUseCase.execute).toHaveBeenCalledExactlyOnceWith({
        userId: USER_ID,
        previousEmail: OLD_EMAIL,
        newEmail: NEW_EMAIL,
      });
      expect(mockUseCase.execute).toHaveBeenCalledWith(USER_ID, NEW_EMAIL);
      expect(mockNotifyUseCase.execute).toHaveBeenCalledWith(USER_ID, NEW_EMAIL);
    });

    it.each([
      [
        "the route answered an error",
        changed(
          OLD_EMAIL,
          NEW_EMAIL,
          APIError.from("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" }),
        ),
      ],
      ["the address is the same, ignoring case", changed("Amara@WUR.nl", NEW_EMAIL)],
      ["the previous email is an ORCID iD", changed("0000-0002-1825-0097", NEW_EMAIL)],
      ["there is no session from before", changed(undefined, NEW_EMAIL)],
      ["there is no session from after", changed(OLD_EMAIL, undefined)],
    ])("carries nothing when %s", async (_case, ctx) => {
      await hook.handleEmailChange(ctx);

      expect(mockCarryUseCase.execute).not.toHaveBeenCalled();
    });

    it("still accepts for a registration's first address, which has nothing to carry", async () => {
      await hook.handleEmailChange(changed("0000-0002-1825-0097", NEW_EMAIL));

      expect(mockUseCase.execute).toHaveBeenCalledWith(USER_ID, NEW_EMAIL);
      expect(mockNotifyUseCase.execute).toHaveBeenCalledWith(USER_ID, NEW_EMAIL);
    });

    it("logs a failed carry by its kind and still accepts", async () => {
      mockCarryUseCase.execute.mockRejectedValue(new Error(`database gone for ${OLD_EMAIL}`));
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);

      await expect(hook.handleEmailChange(changed(OLD_EMAIL, NEW_EMAIL))).resolves.toBeUndefined();

      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ operation: "carry-email-change", failure: "Error" }),
      );
      expect(JSON.stringify(warn.mock.calls)).not.toContain(OLD_EMAIL);
      expect(mockUseCase.execute).toHaveBeenCalledWith(USER_ID, NEW_EMAIL);
    });

    it("does nothing when the change was refused and no session was issued", async () => {
      await hook.handleEmailChange({ context: {} } as unknown as AuthHookContext);

      expect(mockCarryUseCase.execute).not.toHaveBeenCalled();
      expect(mockUseCase.execute).not.toHaveBeenCalled();
      expect(mockNotifyUseCase.execute).not.toHaveBeenCalled();
    });
  });

  describe("handleOAuthCallback", () => {
    it("should call acceptInvitationsForNewUser", async () => {
      const ctx = createMockContext();

      await hook.handleOAuthCallback(ctx);

      expect(mockUseCase.execute).toHaveBeenCalledWith("user-123", "test@example.com");
    });
  });

  describe("acceptInvitationsForNewUser (via handlers)", () => {
    it("processes an already-registered user, so a failed acceptance heals later", async () => {
      const ctx = createMockContext({ registered: true });

      await hook.handleEmailSignIn(ctx);

      expect(mockUseCase.execute).toHaveBeenCalledWith("user-123", "test@example.com");
    });

    it("should skip if user id is missing", async () => {
      const ctx = createMockContext({ userId: null });

      await hook.handleEmailSignIn(ctx);

      expect(mockUseCase.execute).not.toHaveBeenCalled();
    });

    it("should skip if user email is missing", async () => {
      const ctx = createMockContext({ email: null });

      await hook.handleEmailSignIn(ctx);

      expect(mockUseCase.execute).not.toHaveBeenCalled();
    });

    it("should skip if newSession is undefined", async () => {
      const ctx = { context: {} } as unknown as AuthHookContext;

      await hook.handleEmailSignIn(ctx);

      expect(mockUseCase.execute).not.toHaveBeenCalled();
    });

    it("should skip if user is undefined", async () => {
      const ctx = { context: { newSession: {} } } as unknown as AuthHookContext;

      await hook.handleEmailSignIn(ctx);

      expect(mockUseCase.execute).not.toHaveBeenCalled();
    });

    it("should not throw when use case returns failure", async () => {
      mockUseCase.execute.mockResolvedValue(failure(AppError.internal("DB error")));
      const ctx = createMockContext();

      // Should not throw — the hook processes the result but doesn't re-throw
      await expect(hook.handleEmailSignIn(ctx)).resolves.not.toThrow();
      expect(mockUseCase.execute).toHaveBeenCalled();
    });

    it("should not throw when use case throws an error", async () => {
      mockUseCase.execute.mockRejectedValue(new Error("Unexpected error"));
      const ctx = createMockContext();

      // The hook catches all errors to never block auth flow
      await expect(hook.handleEmailSignIn(ctx)).resolves.not.toThrow();
    });

    it("should call use case when invitations are accepted", async () => {
      mockUseCase.execute.mockResolvedValue(success(3));
      const ctx = createMockContext({ userId: "new-user", email: "invited@example.com" });

      await hook.handleEmailSignIn(ctx);

      expect(mockUseCase.execute).toHaveBeenCalledWith("new-user", "invited@example.com");
    });

    it("logs what it accepted by the user id, without the address", async () => {
      mockUseCase.execute.mockResolvedValue(success(2));
      const log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);

      await hook.handleEmailSignIn(
        createMockContext({ userId: "new-user", email: "invited@example.com" }),
      );

      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ userId: "new-user", acceptedCount: 2 }),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain("invited@example.com");
    });
  });

  describe("reactivateProfile (via handlers)", () => {
    const signIns: (
      | "handleEmailSignIn"
      | "handleEmailOtpSignIn"
      | "handleSocialSignIn"
      | "handleOAuthCallback"
      | "handlePasskeySignIn"
    )[] = [
      "handleEmailSignIn",
      "handleEmailOtpSignIn",
      "handleSocialSignIn",
      "handleOAuthCallback",
      "handlePasskeySignIn",
    ];

    it.each(signIns)("reactivates the signed-in profile on %s", async (handler) => {
      await hook[handler](createMockContext());

      expect(reactivateProfile).toHaveBeenCalledExactlyOnceWith("user-123");
    });

    it("only reactivates on a passkey sign-in, which never processed invitations", async () => {
      await hook.handlePasskeySignIn(createMockContext());

      expect(mockUseCase.execute).not.toHaveBeenCalled();
      expect(mockNotifyUseCase.execute).not.toHaveBeenCalled();
    });

    it("leaves the profile alone when an email is only verified", async () => {
      await hook.handleOtpVerify(createMockContext());

      expect(reactivateProfile).not.toHaveBeenCalled();
    });

    it("reactivates nothing without a signed-in user", async () => {
      await hook.handleEmailSignIn(createMockContext({ userId: null }));

      expect(reactivateProfile).not.toHaveBeenCalled();
    });

    it("logs a failed reactivation and signs the user in anyway", async () => {
      reactivateProfile.mockResolvedValue(failure(AppError.internal("outbox unavailable")));
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);

      await expect(hook.handleEmailSignIn(createMockContext())).resolves.toBeUndefined();

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ operation: "profile-reactivation", userId: "user-123" }),
      );
      expect(mockUseCase.execute).toHaveBeenCalled();
    });
  });

  describe("notifyPendingOrganizationInvitations (via handlers)", () => {
    it.each([
      ["handleEmailSignIn"],
      ["handleEmailOtpSignIn"],
      ["handleSocialSignIn"],
      ["handleOAuthCallback"],
      ["handleOtpVerify"],
    ] as const)("runs on %s, the same paths the acceptance runs on", async (handler) => {
      await hook[handler](createMockContext());

      expect(mockNotifyUseCase.execute).toHaveBeenCalledExactlyOnceWith(
        "user-123",
        "test@example.com",
      );
    });

    it("does not look for invitations without a signed-in user", async () => {
      await hook.handleEmailSignIn(createMockContext({ userId: null }));
      await hook.handleEmailSignIn(createMockContext({ email: null }));

      expect(mockNotifyUseCase.execute).not.toHaveBeenCalled();
    });

    it("signs the user in anyway when the use case reports a failure", async () => {
      mockNotifyUseCase.execute.mockResolvedValue(
        failure(AppError.internal("notifications unavailable")),
      );

      await expect(hook.handleEmailSignIn(createMockContext())).resolves.toBeUndefined();
    });

    it("swallows a thrown fault rather than failing a sign-in that succeeded", async () => {
      mockNotifyUseCase.execute.mockRejectedValue(new Error("connection terminated"));
      const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);

      await expect(hook.handleEmailSignIn(createMockContext())).resolves.toBeUndefined();

      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ operation: "organization-invitation-catch-up" }),
      );
    });
  });
});
