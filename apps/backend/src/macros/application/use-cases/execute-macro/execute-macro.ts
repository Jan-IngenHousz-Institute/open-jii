import { Injectable, Logger } from "@nestjs/common";

import type {
  MacroExecutionRequestBody,
  MacroExecutionResponse,
} from "@repo/api/domains/macro/macro.schema";

import { ErrorCodes } from "../../../../common/utils/error-codes";
import type { Result } from "../../../../common/utils/fp-utils";
import { success, failure, AppError } from "../../../../common/utils/fp-utils";
import { MacroRepository } from "../../../core/repositories/macro.repository";
import { MacroSandboxService } from "../../services/macro-sandbox.service";

@Injectable()
export class ExecuteMacroUseCase {
  private readonly logger = new Logger(ExecuteMacroUseCase.name);

  constructor(
    private readonly macroRepository: MacroRepository,
    private readonly sandbox: MacroSandboxService,
  ) {}

  async execute(
    macroId: string,
    request: MacroExecutionRequestBody,
  ): Promise<Result<MacroExecutionResponse>> {
    this.logger.log({
      msg: "Starting single macro execution",
      operation: "executeMacro",
      macroId,
      timeout: request.timeout,
    });

    const macroResult = await this.macroRepository.findScriptById(macroId);
    if (macroResult.isFailure()) {
      return failure(
        AppError.internal("Failed to fetch macro script", ErrorCodes.MACRO_EXECUTION_FAILED),
      );
    }

    const macro = macroResult.value;
    if (!macro) {
      return failure(AppError.notFound(`Macro not found: ${macroId}`, ErrorCodes.MACRO_NOT_FOUND));
    }

    const { results } = await this.sandbox.run(
      macro,
      macroId,
      [{ id: "single", data: request.data, context: request.context }],
      request.timeout ?? 30,
    );
    const { id: _itemId, ...result } = results[0];
    this.logger.log({
      msg: "Macro execution completed",
      operation: "executeMacro",
      macroId,
      success: result.success,
      errorKind: result.errorKind,
    });
    return success(result);
  }
}
