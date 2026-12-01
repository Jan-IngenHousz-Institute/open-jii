/* eslint-disable @typescript-eslint/unbound-method */
import type { ExecutionContext } from "@nestjs/common";
import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { Reflector } from "@nestjs/core";

import type { AuthorizationService } from "./authorization.service";
import type { CanAccessMetadata } from "./can-access.guard";
import { CanAccessGuard } from "./can-access.guard";

describe("CanAccessGuard", () => {
  let reflector: Reflector;
  let authorizationService: AuthorizationService;
  let guard: CanAccessGuard;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: vi.fn(),
    } as unknown as Reflector;
    authorizationService = {
      can: vi.fn(),
    } as unknown as AuthorizationService;
    guard = new CanAccessGuard(reflector, authorizationService);
  });

  function setMetadata(metadata: CanAccessMetadata | undefined) {
    vi.mocked(reflector.getAllAndOverride).mockReturnValue(metadata);
  }

  function createContext(options?: {
    userId?: string;
    params?: Record<string, string>;
    path?: string;
    method?: string;
    query?: Record<string, unknown>;
    body?: unknown;
  }): ExecutionContext {
    const handler = vi.fn();
    const request = {
      session: options?.userId ? { user: { id: options.userId } } : null,
      params: options?.params ?? {},
      path: options?.path ?? "/test",
      method: options?.method ?? "GET",
      query: options?.query ?? {},
      body: options?.body,
    };

    return {
      getType: () => "http",
      getHandler: () => handler,
      getClass: () => class TestController {},
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
  }

  function createToolContext(input: unknown, userId?: string): ExecutionContext {
    const mcpContext = { authInfo: userId ? { extra: { userId } } : undefined };
    return {
      getType: () => "mcp",
      getArgs: () => [input, mcpContext],
      getHandler: () => vi.fn(),
      getClass: () => class TestTools {},
    } as unknown as ExecutionContext;
  }

  it("authorizes a tool call as the access token's user against the id argument", async () => {
    const userId = crypto.randomUUID();
    const id = crypto.randomUUID();
    setMetadata({ resource: "experiment", action: "read" });
    vi.mocked(authorizationService.can).mockResolvedValue({
      allow: true,
      reason: "org-role",
      organizationId: null,
    });

    await expect(guard.canActivate(createToolContext({ id }, userId))).resolves.toBe(true);
    expect(authorizationService.can).toHaveBeenCalledWith(userId, {
      resourceType: "experiment",
      resourceId: id,
      action: "read",
    });
  });

  it("refuses a tool call the access token's user may not make", async () => {
    setMetadata({ resource: "experiment", action: "update" });
    vi.mocked(authorizationService.can).mockResolvedValue({
      allow: false,
      reason: "forbidden",
      organizationId: null,
    });

    await expect(
      guard.canActivate(createToolContext({ id: crypto.randomUUID() }, crypto.randomUUID())),
    ).rejects.toThrow("You cannot update this experiment");
  });

  it("fails closed on a tool call with no verified user", async () => {
    setMetadata({ resource: "experiment", action: "read" });

    await expect(
      guard.canActivate(createToolContext({ id: crypto.randomUUID() })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(authorizationService.can).not.toHaveBeenCalled();
  });

  it("allows routes without CanAccess metadata", async () => {
    setMetadata(undefined);

    await expect(guard.canActivate(createContext())).resolves.toBe(true);
    expect(authorizationService.can).not.toHaveBeenCalled();
  });

  it("fails closed when the authenticated user is missing", async () => {
    setMetadata({ resource: "experiment", action: "read" });

    await expect(
      guard.canActivate(createContext({ params: { id: crypto.randomUUID() } })),
    ).rejects.toThrow(ForbiddenException);
    expect(authorizationService.can).not.toHaveBeenCalled();
  });

  it("rejects a route that does not provide its configured resource id", async () => {
    setMetadata({ resource: "experiment", action: "manage" });

    await expect(guard.canActivate(createContext({ userId: crypto.randomUUID() }))).rejects.toThrow(
      ForbiddenException,
    );
    expect(authorizationService.can).not.toHaveBeenCalled();
  });

  it("rejects an invalid resource id before consulting authorization", async () => {
    setMetadata({ resource: "experiment", action: "read" });

    await expect(
      guard.canActivate(
        createContext({ userId: crypto.randomUUID(), params: { id: "not-a-uuid" } }),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(authorizationService.can).not.toHaveBeenCalled();
  });

  it("delegates the declared resource and action to AuthorizationService", async () => {
    const userId = crypto.randomUUID();
    const resourceId = crypto.randomUUID();
    setMetadata({ resource: "experiment", action: "manage" });
    vi.mocked(authorizationService.can).mockResolvedValue({
      allow: true,
      reason: "org-role",
      organizationId: null,
    });

    await expect(
      guard.canActivate(createContext({ userId, params: { id: resourceId } })),
    ).resolves.toBe(true);
    expect(authorizationService.can).toHaveBeenCalledWith(userId, {
      resourceType: "experiment",
      resourceId,
      action: "manage",
    });
  });

  it("supports a custom route parameter", async () => {
    const userId = crypto.randomUUID();
    const resourceId = crypto.randomUUID();
    setMetadata({ resource: "experiment", action: "update", param: "experimentId" });
    vi.mocked(authorizationService.can).mockResolvedValue({
      allow: true,
      reason: "org-role",
      organizationId: null,
    });

    await expect(
      guard.canActivate(createContext({ userId, params: { experimentId: resourceId } })),
    ).resolves.toBe(true);
    expect(authorizationService.can).toHaveBeenCalledWith(userId, {
      resourceType: "experiment",
      resourceId,
      action: "update",
    });
  });

  describe("payload that contradicts the URL", () => {
    const userId = crypto.randomUUID();

    beforeEach(() => {
      setMetadata({ resource: "experiment", action: "read" });
      vi.mocked(authorizationService.can).mockResolvedValue({
        allow: true,
        reason: "org-role",
        organizationId: null,
      });
    });

    it("rejects a query param that replaces the authorized path id", async () => {
      await expect(
        guard.canActivate(
          createContext({
            userId,
            method: "GET",
            params: { id: crypto.randomUUID() },
            query: { id: crypto.randomUUID() },
          }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(authorizationService.can).not.toHaveBeenCalled();
    });

    it("rejects a body field that replaces the authorized path id", async () => {
      await expect(
        guard.canActivate(
          createContext({
            userId,
            method: "POST",
            params: { id: crypto.randomUUID() },
            body: { id: crypto.randomUUID() },
          }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(authorizationService.can).not.toHaveBeenCalled();
    });

    it("rejects a contradicted path param the decorator does not name", async () => {
      setMetadata({ resource: "workbook", action: "read" });

      await expect(
        guard.canActivate(
          createContext({
            userId,
            method: "GET",
            params: { id: crypto.randomUUID(), versionId: crypto.randomUUID() },
            query: { versionId: crypto.randomUUID() },
          }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(authorizationService.can).not.toHaveBeenCalled();
    });

    it("allows a payload that restates a path param verbatim", async () => {
      const resourceId = crypto.randomUUID();

      await expect(
        guard.canActivate(
          createContext({
            userId,
            method: "GET",
            params: { id: resourceId },
            query: { id: resourceId },
          }),
        ),
      ).resolves.toBe(true);
    });

    it("rejects a repeated query key, which arrives as an array rather than a string", async () => {
      const resourceId = crypto.randomUUID();

      await expect(
        guard.canActivate(
          createContext({
            userId,
            method: "GET",
            params: { id: resourceId },
            query: { id: [resourceId, resourceId] },
          }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(authorizationService.can).not.toHaveBeenCalled();
    });

    it("ignores a query param on a write, which the request decoder never reads", async () => {
      const resourceId = crypto.randomUUID();

      await expect(
        guard.canActivate(
          createContext({
            userId,
            method: "POST",
            params: { id: resourceId },
            query: { id: crypto.randomUUID() },
            body: {},
          }),
        ),
      ).resolves.toBe(true);
    });
  });

  it("maps a missing resource decision to not-found", async () => {
    setMetadata({ resource: "experiment", action: "read" });
    vi.mocked(authorizationService.can).mockResolvedValue({
      allow: false,
      reason: "not-found",
      organizationId: null,
    });

    await expect(
      guard.canActivate(
        createContext({ userId: crypto.randomUUID(), params: { id: crypto.randomUUID() } }),
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it("maps an authorization denial to forbidden", async () => {
    setMetadata({ resource: "experiment", action: "manage" });
    vi.mocked(authorizationService.can).mockResolvedValue({
      allow: false,
      reason: "forbidden",
      organizationId: null,
    });

    await expect(
      guard.canActivate(
        createContext({ userId: crypto.randomUUID(), params: { id: crypto.randomUUID() } }),
      ),
    ).rejects.toThrow("You cannot manage this experiment");
  });
});
