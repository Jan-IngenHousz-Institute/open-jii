import { Inject, Injectable, SetMetadata } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthGuard } from "@thallesp/nestjs-better-auth";
import type { IncomingMessage } from "node:http";

import { operationPrincipal } from "../../mcp/internal-operation-dispatch";

const SKIP_SESSION_LOOKUP = Symbol("skip-session-lookup");

export const SkipSessionLookup = () => SetMetadata(SKIP_SESSION_LOOKUP, true);

@Injectable()
export class SessionGuard extends AuthGuard {
  @Inject(Reflector)
  private readonly sessionReflector!: Reflector;

  override canActivate(context: ExecutionContext): Promise<boolean> {
    if (
      context.getType<string>() === "mcp" ||
      Reflect.getMetadata(SKIP_SESSION_LOOKUP, context.getClass()) === true
    ) {
      return Promise.resolve(true);
    }
    if (context.getType() === "http") {
      const user = operationPrincipal(context.switchToHttp().getRequest<IncomingMessage>());
      if (user) {
        // The MCP principal has no web session or active organization.
        const guard = new AuthGuard(this.sessionReflector, {
          auth: { api: { getSession: () => ({ user }) } },
        });
        return guard.canActivate(context);
      }
    }
    return super.canActivate(context);
  }
}
