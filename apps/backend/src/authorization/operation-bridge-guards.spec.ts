import { Controller, Get, Req } from "@nestjs/common";
import type { INestApplication } from "@nestjs/common";
import { APP_GUARD, HttpAdapterHost } from "@nestjs/core";
import { Test } from "@nestjs/testing";
import {
  AllowAnonymous,
  AuthModule,
  MemberHasPermission,
  OptionalAuth,
  OrgRoles,
  RequireActiveOrg,
  Roles,
  UserHasPermission,
} from "@thallesp/nestjs-better-auth";

import { auth } from "@repo/auth/server";

import { SessionGuard } from "../common/guards/session.guard";
import type { OperationPrincipal } from "../common/modules/mcp/services/auth/operation-principal";
import { InternalOperationDispatch } from "../common/modules/mcp/services/dispatch/internal-operation-dispatch";

// One route behind each decorator the Better Auth guard reads. A bridged read carries the
// researcher alone, so only the routes that need no session, organization or role answer it.
@Controller("bridge-guards")
class GuardedRoutes {
  @Get("optional-auth")
  @OptionalAuth()
  optionalAuth(@Req() request: { user?: { id: string } | null }) {
    return { user: request.user?.id ?? null };
  }

  @Get("allow-anonymous")
  @AllowAnonymous()
  allowAnonymous() {
    return { answered: true };
  }

  @Get("active-organization")
  @RequireActiveOrg()
  activeOrganization() {
    return { answered: true };
  }

  @Get("organization-role")
  @OrgRoles(["owner"])
  organizationRole() {
    return { answered: true };
  }

  @Get("organization-permission")
  @MemberHasPermission({ permissions: { organization: ["update"] } })
  organizationPermission() {
    return { answered: true };
  }

  @Get("system-role")
  @Roles(["admin"])
  systemRole() {
    return { answered: true };
  }

  @Get("user-permission")
  @UserHasPermission({ permissions: { user: ["list"] } })
  userPermission() {
    return { answered: true };
  }
}

describe("a bridged read behind each Better Auth decorator", () => {
  const researcher = {
    id: crypto.randomUUID(),
    name: "Bridged Researcher",
    email: "bridged@example.com",
  } as OperationPrincipal;
  let app: INestApplication;
  let dispatch: InternalOperationDispatch;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [
        AuthModule.forRoot({ auth, disableGlobalAuthGuard: true, disableControllers: true }),
      ],
      controllers: [GuardedRoutes],
      providers: [{ provide: APP_GUARD, useClass: SessionGuard }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    dispatch = new InternalOperationDispatch(app.get(HttpAdapterHost));
  });

  afterAll(async () => {
    dispatch.onApplicationShutdown();
    await app.close();
  });

  it("is seen by an optional-auth route and passes an anonymous one", async () => {
    await expect(dispatch.get("/bridge-guards/optional-auth", researcher)).resolves.toEqual({
      user: researcher.id,
    });
    await expect(dispatch.get("/bridge-guards/allow-anonymous", researcher)).resolves.toEqual({
      answered: true,
    });
  });

  it.each([
    ["active-organization", "Active organization is required"],
    ["organization-role", "Active organization is required"],
    ["organization-permission", "Insufficient permissions"],
    ["system-role", "Insufficient permissions"],
    ["user-permission", "Insufficient permissions"],
  ])("is refused by the %s route", async (route, message) => {
    await expect(dispatch.get(`/bridge-guards/${route}`, researcher)).rejects.toMatchObject({
      status: 403,
      message,
    });
  });
});
