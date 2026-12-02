import { Logger } from "@nestjs/common";
import { inspect } from "node:util";
import type { MockInstance } from "vitest";

import { AppError, failure, success } from "../../../../common/utils/fp-utils";
import type { NewsletterPort } from "../../../../newsletter/core/ports/newsletter.port";
import type { NotificationDispatchService } from "../../../../notifications/application/services/notification-dispatch.service";
import type { UserRepository } from "../../../core/repositories/user.repository";
import { CarryEmailChangeUseCase } from "./carry-email-change";

const USER_ID = "7b0c6a52-2f42-4d1b-9a8e-3c1f4b6d9e10";
const PREVIOUS = "amara@knust.edu.gh";
const NEW = "amara@wur.nl";

function build() {
  const calls: string[] = [];
  const record =
    <T>(name: string, value: T) =>
    () => {
      calls.push(name);
      return Promise.resolve(value);
    };

  const moveInvitations = vi.fn(
    record("invitations", success({ held: true, moved: 1, retired: 0 })),
  );
  const moveSubscription = vi.fn(record("newsletter", success(undefined)));
  const dispatch = vi.fn(record("notice", success({ created: 1, queued: 1 })));

  const useCase = new CarryEmailChangeUseCase(
    { moveInvitations } as unknown as UserRepository,
    { moveSubscription } as unknown as NewsletterPort,
    { dispatch } as unknown as NotificationDispatchService,
  );
  useCase.moveRetryDelaysMs = [0, 0, 0];

  return { useCase, calls, moveInvitations, moveSubscription, dispatch };
}

describe("CarryEmailChangeUseCase", () => {
  let logError: MockInstance<Logger["error"]>;

  beforeEach(() => {
    logError = vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs each step in order with the right addresses", async () => {
    const steps = build();

    await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

    expect(steps.calls).toEqual(["invitations", "notice", "newsletter"]);
    expect(steps.moveInvitations).toHaveBeenCalledExactlyOnceWith(USER_ID, PREVIOUS, NEW);
    expect(steps.moveSubscription).toHaveBeenCalledExactlyOnceWith(PREVIOUS, NEW);
    expect(steps.dispatch).toHaveBeenCalledExactlyOnceWith({
      type: "email_address_changed",
      recipientIds: [USER_ID],
      actorId: null,
      params: { previousEmail: PREVIOUS, newEmail: NEW },
    });
    expect(logError).not.toHaveBeenCalled();
  });

  it.each([
    ["moveSubscription", "move-newsletter-subscription"],
    ["dispatch", "notify-previous-address"],
  ] as const)("runs every other step when %s fails, and logs it", async (stepName, logged) => {
    const steps = build();
    steps[stepName].mockResolvedValueOnce(failure(AppError.internal("down")) as never);

    await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

    expect(steps.moveInvitations).toHaveBeenCalledTimes(1);
    expect(steps.moveSubscription).toHaveBeenCalledTimes(1);
    expect(steps.dispatch).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(logError).toHaveBeenCalled());
    expect(logError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ operation: "carry-email-change", step: logged, userId: USER_ID }),
    );
  });

  it("tries a failed move again, then runs the later steps once", async () => {
    const steps = build();
    steps.moveInvitations
      .mockResolvedValueOnce(failure(AppError.internal("connection reset")))
      .mockResolvedValueOnce(failure(AppError.internal("connection reset")));

    await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

    expect(steps.moveInvitations).toHaveBeenCalledTimes(3);
    expect(steps.dispatch).toHaveBeenCalledTimes(1);
    expect(steps.moveSubscription).toHaveBeenCalledTimes(1);
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs a move that keeps failing once, after its last try, and runs the later steps", async () => {
    const steps = build();
    steps.moveInvitations.mockResolvedValue(failure(AppError.internal("database gone")));

    await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

    expect(steps.moveInvitations).toHaveBeenCalledTimes(4);
    expect(logError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ step: "move-invitations", failure: "INTERNAL_ERROR" }),
    );
    expect(steps.dispatch).toHaveBeenCalledTimes(1);
    expect(steps.moveSubscription).toHaveBeenCalledTimes(1);
  });

  it("waits the configured delays between tries", async () => {
    const steps = build();
    steps.useCase.moveRetryDelaysMs = [20, 20, 20];
    steps.moveInvitations.mockResolvedValue(failure(AppError.internal("database gone")));
    const started = performance.now();

    await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

    expect(performance.now() - started).toBeGreaterThanOrEqual(55);
  });

  it("carries nothing, and tells nobody, for an address the account does not hold", async () => {
    const steps = build();
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
    steps.moveInvitations.mockResolvedValueOnce(success({ held: false, moved: 0, retired: 0 }));

    await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

    expect(steps.dispatch).not.toHaveBeenCalled();
    expect(steps.moveSubscription).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ operation: "carry-email-change", userId: USER_ID }),
    );
    expect(inspect(warn.mock.calls, { depth: 10 })).not.toMatch(/amara@/);
  });

  it("finishes while the newsletter step is still waiting on its provider", async () => {
    const steps = build();
    let reject: (error: unknown) => void = () => undefined;
    steps.moveSubscription.mockReturnValueOnce(
      new Promise((_resolve, rejectWith) => {
        reject = rejectWith;
      }),
    );
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    try {
      await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

      expect(steps.moveSubscription).toHaveBeenCalledTimes(1);
      expect(steps.dispatch).toHaveBeenCalledTimes(1);
      expect(logError).not.toHaveBeenCalled();

      reject(
        Object.assign(new Error(`timeout of 30000ms moving ${PREVIOUS}`), { code: "ECONNABORTED" }),
      );
      await vi.waitFor(() =>
        expect(logError).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            step: "move-newsletter-subscription",
            failure: "ECONNABORTED",
          }),
        ),
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(unhandled).not.toHaveBeenCalled();
      expect(logged()).not.toContain(PREVIOUS);
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  // What the logger receives, messages included; JSON would turn an Error into "{}".
  const logged = () => inspect(logError.mock.calls, { depth: 10 });

  it("logs the kind of a failed query, not its message, which quotes both addresses", async () => {
    const steps = build();
    steps.moveInvitations.mockResolvedValue(
      failure(
        AppError.internal(
          `Failed query: update "organization_invitations" params: ${NEW},${PREVIOUS}`,
        ),
      ),
    );

    await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

    expect(logError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ step: "move-invitations", failure: "INTERNAL_ERROR" }),
    );
    expect(logged()).not.toContain(PREVIOUS);
    expect(logged()).not.toContain(NEW);
  });

  it("runs the later steps when one throws, and logs no address from its message", async () => {
    const steps = build();
    steps.moveSubscription.mockRejectedValueOnce(
      Object.assign(new Error(`rejected ${PREVIOUS} for ${NEW}`), { code: "ECONNRESET" }),
    );
    steps.dispatch.mockRejectedValueOnce(new TypeError(`no recipient ${PREVIOUS}`));

    await steps.useCase.execute({ userId: USER_ID, previousEmail: PREVIOUS, newEmail: NEW });

    expect(steps.moveSubscription).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(logError).toHaveBeenCalledTimes(2));
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ step: "notify-previous-address", failure: "TypeError" }),
    );
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({ step: "move-newsletter-subscription", failure: "ECONNRESET" }),
    );
    expect(logged()).not.toContain(PREVIOUS);
    expect(logged()).not.toContain(NEW);
  });
});
