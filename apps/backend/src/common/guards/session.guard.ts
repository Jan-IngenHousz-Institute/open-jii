import { Injectable, SetMetadata } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { AuthGuard } from "@thallesp/nestjs-better-auth";

const SKIP_SESSION_LOOKUP = Symbol("skip-session-lookup");

export const SkipSessionLookup = () => SetMetadata(SKIP_SESSION_LOOKUP, true);

@Injectable()
export class SessionGuard extends AuthGuard {
  override canActivate(context: ExecutionContext): Promise<boolean> {
    if (
      context.getType<string>() === "mcp" ||
      Reflect.getMetadata(SKIP_SESSION_LOOKUP, context.getClass()) === true
    ) {
      return Promise.resolve(true);
    }
    return super.canActivate(context);
  }
}
