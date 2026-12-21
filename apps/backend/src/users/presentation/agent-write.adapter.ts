import { Injectable } from "@nestjs/common";
import { ORPCError } from "@orpc/server";

import type {
  AgentWritePort,
  StartWrite,
  FinishWrite,
} from "../../common/modules/mcp/services/dispatch/agent-write.port";
import type { Result } from "../../common/utils/fp-utils";
import { BeginAgentWriteUseCase } from "../application/use-cases/begin-agent-write/begin-agent-write";
import { FinishAgentWriteUseCase } from "../application/use-cases/finish-agent-write/finish-agent-write";

function receipt<T>(result: Result<T>): T {
  if (result.isSuccess()) return result.value;
  const { code, message, statusCode } = result.error;
  throw Object.assign(new ORPCError(code, { message }), { status: statusCode });
}

@Injectable()
export class AgentWriteAdapter implements AgentWritePort {
  constructor(
    private readonly beginWrite: BeginAgentWriteUseCase,
    private readonly finishWrite: FinishAgentWriteUseCase,
  ) {}
  async begin(request: StartWrite, signal?: AbortSignal) {
    return receipt(await this.beginWrite.execute(request, signal));
  }
  async finish(writeId: string, result: FinishWrite) {
    return receipt(await this.finishWrite.execute(writeId, result));
  }
}
