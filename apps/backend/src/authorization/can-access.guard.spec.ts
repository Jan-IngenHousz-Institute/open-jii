/* eslint-disable @typescript-eslint/unbound-method */
import type { ExecutionContext } from "@nestjs/common";
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import type { Reflector } from "@nestjs/core";
import { ExecutionContextHost } from "@nestjs/core/helpers/execution-context-host";

import { db } from "@repo/database";

import { assertSuccess } from "../common/utils/fp-utils";
import { McpCaller } from "../mcp/mcp-caller";
import { TestHarness } from "../test/test-harness";
import { DeleteUserUseCase } from "../users/application/use-cases/delete-user/delete-user";
import { UserRepository } from "../users/core/repositories/user.repository";
import type { AuthorizationService } from "./authorization.service";
import type { CanAccessMetadata } from "./can-access.guard";
import { CAN_ACCESS_KEY, CanAccessGuard } from "./can-access.guard";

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
    guard = new CanAccessGuard(
      reflector,
      authorizationService,
      new McpCaller(new UserRepository(db)),
    );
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

describe("CanAccessGuard for MCP tools", () => {
  const app = TestHarness.App;
  let guard: CanAccessGuard;

  beforeAll(async () => {
    await app.setup();
    guard = app.module.get(CanAccessGuard);
  });

  beforeEach(async () => {
    await app.beforeEach();
  });

  afterAll(async () => {
    await app.teardown();
  });

  function toolContext(input: object, userId?: string, param = "id") {
    const handler = () => undefined;
    Reflect.defineMetadata(
      CAN_ACCESS_KEY,
      { resource: "experiment", action: "read", param },
      handler,
    );
    const context = new ExecutionContextHost(
      [input, { authInfo: userId ? { extra: { userId } } : undefined }],
      class ExperimentTool {},
      handler,
    );
    context.setType("mcp");
    return context;
  }

  it("uses the verified token caller and the named tool argument", async () => {
    const owner = await app.createTestUser();
    const other = await app.createTestUser();
    const { experiment } = await app.createExperiment({
      name: "Guarded private trial",
      userId: owner,
    });

    await expect(
      guard.canActivate(
        toolContext({ experimentId: experiment.id, userId: other }, owner, "experimentId"),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        toolContext({ experimentId: experiment.id, userId: owner }, other, "experimentId"),
      ),
    ).rejects.toMatchObject({ status: 403, message: "You cannot read this experiment" });
  });

  it("fails closed without a verified caller", async () => {
    await expect(
      guard.canActivate(toolContext({ id: crypto.randomUUID(), userId: crypto.randomUUID() })),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("refuses a closed account for both a valid and a malformed resource id", async () => {
    const owner = await app.createTestUser();
    const closed = await app.createTestUser();
    await app.personalOrganizationId(closed);
    const { experiment } = await app.createExperiment({
      name: "Guarded public trial",
      userId: owner,
      visibility: "public",
    });
    assertSuccess(await app.module.get(DeleteUserUseCase).execute(closed));

    for (const id of [experiment.id, "invalid"]) {
      await expect(guard.canActivate(toolContext({ id }, closed))).rejects.toMatchObject({
        status: 401,
        message: "This tool needs an active openJII account.",
      });
    }
  });

  it.each([{ id: "invalid" }, {}])(
    "returns 400 for an open account with argument %j",
    async (input) => {
      const userId = await app.createTestUser();
      await expect(guard.canActivate(toolContext(input, userId))).rejects.toMatchObject({
        status: 400,
        message: "Invalid id",
      });
    },
  );
});
