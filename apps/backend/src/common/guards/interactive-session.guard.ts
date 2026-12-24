import { Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

import { auth } from "@repo/auth/server";

import { operationPrincipal } from "../modules/mcp/services/auth/operation-principal";

type CurrentSession = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

/**
 * Lets in a signed-in browser or app only. An API key, a bearer token and an operation run for a
 * connected app are refused. The session is read again past the cookie cache and replaces the one
 * on the request, so a revoked session stops at once and later guards see the current account.
 */
@Injectable()
export class InteractiveSessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const request = context
      .switchToHttp()
      .getRequest<Request & { session?: CurrentSession; user?: CurrentSession["user"] }>();
    const { cookie, authorization } = request.headers;
    if (
      // Express answers HEAD on every GET route.
      request.method === "HEAD" ||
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
    if (
      current?.user.id !== request.session.user.id ||
      current.session.id !== request.session.session.id
    )
      return false;
    request.session = current;
    request.user = current.user;
    return true;
  }
}
