import { Injectable } from "@nestjs/common";
import type { ExecutionContext } from "@nestjs/common";
import { AuthGuard } from "@thallesp/nestjs-better-auth";

/**
 * The session guard for HTTP routes. A tool call is not a route: the MCP endpoint's token gate
 * has already identified its caller, and the library guard would read the tool's arguments as
 * a request, write `session` and `user` onto them, and fail on a context type it does not know.
 */
@Injectable()
export class SessionGuard extends AuthGuard {
  override canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType<string>() === "mcp") {
      return Promise.resolve(true);
    }
    return super.canActivate(context);
  }
}
