import { Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { UserSession } from "@thallesp/nestjs-better-auth";
import type { Request } from "express";

import { auth } from "@repo/auth/server";

/**
 * An API key also gets a session, and a revoked session lives on in its cookie for up to a day.
 * Only the cookie is read here, past its cache, so this is the person who is signed in now.
 */
export const signedInSession = ({ cookie = "" }: Request["headers"]) =>
  auth.api.getSession({
    headers: new Headers({ cookie }),
    query: { disableCookieCache: true, disableRefresh: true },
  });

/** Lets in only a person signed in with a session cookie. */
@Injectable()
export class InteractiveSessionGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request & Partial<UserSession>>();
    const current = await signedInSession(request.headers);
    if (!current) return false;
    Object.assign(request, { session: current, user: current.user });
    return true;
  }
}
