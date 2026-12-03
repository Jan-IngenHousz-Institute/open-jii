import { Injectable } from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";

import { zWhoAmIInput, zWhoAmIOutput } from "@repo/api/domains/user/user.tools.schema";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { formatDates } from "../../common/utils/date-formatter";
import { mcpUserId, throwMcpFailure } from "../../mcp/mcp-caller";
import { ListMyOrganizationsUseCase } from "../../organizations/application/use-cases/list-my-organizations/list-my-organizations";
import { GetUserUseCase } from "../application/use-cases/get-user/get-user";

@Injectable()
export class UserTools {
  constructor(
    private readonly getUser: GetUserUseCase,
    private readonly listMyOrganizations: ListMyOrganizationsUseCase,
  ) {}

  @Tool({
    ...TOOL_REGISTRY.who_am_i,
    inputSchema: zWhoAmIInput,
    outputSchema: zWhoAmIOutput,
  })
  async whoAmI(_input: unknown, context: McpContext) {
    const userId = mcpUserId(context);
    const [user, organizations] = await Promise.all([
      this.getUser.execute(userId, userId),
      this.listMyOrganizations.execute(userId),
    ]);

    if (user.isFailure()) {
      throwMcpFailure(user);
    }
    if (organizations.isFailure()) {
      throwMcpFailure(organizations);
    }
    return zWhoAmIOutput.parse({
      user: formatDates(user.value),
      organizations: organizations.value,
    });
  }
}
