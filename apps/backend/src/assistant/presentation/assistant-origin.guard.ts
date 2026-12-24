import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import type { ConfigType } from "@nestjs/config";
import type { Request } from "express";

import corsConfig from "../../common/config/cors.config";

/**
 * Lets only the web app change anything. The session cookie also reaches this API from sibling
 * openjii.org sites, and a browser sends a simple request without asking first, so CORS alone
 * hides the reply and does not stop the request. Every browser names the origin on these methods.
 */
@Injectable()
export class AssistantOriginGuard implements CanActivate {
  constructor(@Inject(corsConfig.KEY) private readonly cors: ConfigType<typeof corsConfig>) {}

  canActivate(context: ExecutionContext): boolean {
    const { method, headers } = context.switchToHttp().getRequest<Request>();
    const isAllowed =
      method === "GET" ||
      (headers.origin !== undefined && this.cors.options.origin.includes(headers.origin));
    if (!isAllowed) throw new ForbiddenException("This request did not come from openJII");
    return true;
  }
}
