import { Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { UserSession } from "@thallesp/nestjs-better-auth";
import type { Request } from "express";

import { auth } from "@repo/auth/server";

import { operationPrincipal } from "../../common/modules/mcp/services/auth/operation-principal";

@Injectable()
export class InteractiveSessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request & { session?: UserSession }>();
    const { cookie, authorization } = request.headers;
    if (
      request.method !== "GET" ||
      !cookie ||
      authorization !== undefined ||
      request.headers["x-api-key"] !== undefined ||
      operationPrincipal(request) ||
      !request.session?.session.id
    )
      return false;
    const current = await auth.api.getSession({
      headers: new Headers({ cookie }),
      query: { disableCookieCache: true, disableRefresh: true },
    });
    return (
      current?.user.id === request.session.user.id &&
      current.session.id === request.session.session.id
    );
  }
}
