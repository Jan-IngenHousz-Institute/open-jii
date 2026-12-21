import { Injectable } from "@nestjs/common";

import { OperationCatalogue } from "../../../../common/modules/mcp/services/catalogue/operation-catalogue";
import type { StartWrite } from "../../../../common/modules/mcp/services/dispatch/agent-write.port";
import { digest } from "../../../../common/modules/mcp/services/dispatch/digest";
import {
  tryCatch,
  AppError,
  defaultRepositoryErrorMapper,
  failure,
} from "../../../../common/utils/fp-utils";
import { AgentWriteRepository } from "../../../core/repositories/agent-write.repository";

@Injectable()
export class BeginAgentWriteUseCase {
  constructor(
    private readonly repository: AgentWriteRepository,
    private readonly catalogue: OperationCatalogue,
  ) {}
  async execute(request: StartWrite, signal?: AbortSignal) {
    if (!this.catalogue.published(request.operation)?.mutation)
      return failure(AppError.forbidden("Access lost.", "access_lost"));
    return tryCatch(
      () =>
        this.repository.begin(
          {
            ...request,
            // A reconnected client cannot reclaim a receipt from an earlier grant.
            requestHash: digest([
              request.requestHash,
              request.grantId,
              request.grantVersion,
              request.writePolicyVersion,
            ]),
          },
          signal,
        ),
      (error) =>
        signal?.aborted
          ? AppError.timeout("Reservation cancelled.")
          : defaultRepositoryErrorMapper(error),
    );
  }
}
