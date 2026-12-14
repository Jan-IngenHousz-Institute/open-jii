import { Reflector } from "@nestjs/core";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host";

import { auth } from "@repo/auth/server";

import { SessionGuard, SkipSessionLookup } from "./session.guard";

describe("SessionGuard", () => {
  const guard = new SessionGuard(new Reflector(), { auth });
  const getSession = vi.mocked(auth.api.getSession);

  beforeEach(() => {
    getSession.mockClear();
  });

  it("skips session lookup for a tool call", async () => {
    const context = new ExecutionContextHost([{}, {}]);
    context.setType("mcp");

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(getSession).not.toHaveBeenCalled();
  });

  it("skips session lookup for the controller that verifies its own token", async () => {
    @SkipSessionLookup()
    class TokenController {}

    const context = new ExecutionContextHost([{}], TokenController, () => undefined);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(getSession).not.toHaveBeenCalled();
  });

  it("still requires a session for a protected HTTP route", async () => {
    class AccountController {}

    const context = new ExecutionContextHost([{ headers: {} }], AccountController, () => undefined);
    getSession.mockResolvedValueOnce(null);
    await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 401 });
    expect(getSession).toHaveBeenCalledOnce();
  });
});
