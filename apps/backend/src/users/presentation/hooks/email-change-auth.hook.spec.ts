import { Logger } from "@nestjs/common";
import type { AuthHookContext } from "@thallesp/nestjs-better-auth";
import { APIError } from "better-auth/api";

import type { CarryEmailChangeUseCase } from "../../application/use-cases/carry-email-change/carry-email-change";
import { EmailChangeAuthHook } from "./email-change-auth.hook";

const USER_ID = "owner-1";
const OLD_EMAIL = "amara@knust.edu.gh";
const NEW_EMAIL = "amara@wur.nl";

function hookWith() {
  const execute = vi.fn().mockResolvedValue(undefined);
  const hook = new EmailChangeAuthHook({ execute } as unknown as CarryEmailChangeUseCase);
  return { hook, execute };
}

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

describe("EmailChangeAuthHook", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("carries the change from the address before it to the one after it", async () => {
    const { hook, execute } = hookWith();

    await hook.carryEmailChange(changed(OLD_EMAIL, NEW_EMAIL));

    expect(execute).toHaveBeenCalledExactlyOnceWith({
      userId: USER_ID,
      previousEmail: OLD_EMAIL,
      newEmail: NEW_EMAIL,
    });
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
  ])("does nothing when %s", async (_case, ctx) => {
    const { hook, execute } = hookWith();

    await hook.carryEmailChange(ctx);

    expect(execute).not.toHaveBeenCalled();
  });

  it("logs a failure instead of failing the finished change", async () => {
    const { hook, execute } = hookWith();
    execute.mockRejectedValue(new Error("database gone"));
    const warn = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);

    await expect(hook.carryEmailChange(changed(OLD_EMAIL, NEW_EMAIL))).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ operation: "carry-email-change" }),
    );
  });
});
