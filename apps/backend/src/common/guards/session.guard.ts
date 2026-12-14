import { AiExecutionContext } from "@nestjs/ai";
import { Inject, Injectable, SetMetadata } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthGuard } from "@thallesp/nestjs-better-auth";
import type { IncomingMessage } from "node:http";

import { operationPrincipal } from "../../mcp/operation-principal";

const SKIP_SESSION_LOOKUP = Symbol("skip-session-lookup");

export const SkipSessionLookup = () => SetMetadata(SKIP_SESSION_LOOKUP, true);

@Injectable()
export class SessionGuard extends AuthGuard {
  @Inject(Reflector)
  private readonly sessionReflector!: Reflector;

  override canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType<string>() === "ai") {
      // Only the HTTP guard looks up the session. Argument zero here is model input.
      const request = AiExecutionContext.create(context).getRequest<{
        user?: { id: string };
        session?: { user?: { id: string } };
      }>();
      return Promise.resolve(!!request?.user?.id && request.user.id === request.session?.user?.id);
    }
    if (
      context.getType<string>() === "mcp" ||
      Reflect.getMetadata(SKIP_SESSION_LOOKUP, context.getClass()) === true
    ) {
      return Promise.resolve(true);
    }
    if (context.getType() === "http") {
      const user = operationPrincipal(context.switchToHttp().getRequest<IncomingMessage>());
      if (user) {
        // A read run for an MCP tool call carries the researcher alone: no web session, active
        // organization or role, so a route that requires one of those refuses it.
        const guard = new AuthGuard(this.sessionReflector, {
          auth: { api: { getSession: () => Promise.resolve({ user }) } },
        });
        return guard.canActivate(context);
      }
    }
    return super.canActivate(context);
  }
}
