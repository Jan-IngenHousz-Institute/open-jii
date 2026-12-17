import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";

import { zWhoAmIInput, zWhoAmIOutput } from "@repo/api/domains/user/user.tools.schema";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { McpCaller, throwMcpFailure } from "../../authorization/mcp-caller";
import { ListMyOrganizationsUseCase } from "../../organizations/application/use-cases/list-my-organizations/list-my-organizations";

@Injectable()
export class UserTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly listMyOrganizations: ListMyOrganizationsUseCase,
  ) {}

  @Tool({
    ...TOOL_REGISTRY.who_am_i,
    inputSchema: zWhoAmIInput,
    outputSchema: zWhoAmIOutput,
  })
  async whoAmI(_input: unknown, context: McpContext) {
    const user = await this.caller.resolve(context);
    const organizations = await this.listMyOrganizations.execute(user.id);
    if (organizations.isFailure()) {
      throwMcpFailure(organizations);
    }
    return zWhoAmIOutput.parse({ user, organizations: organizations.value });
  }
}
