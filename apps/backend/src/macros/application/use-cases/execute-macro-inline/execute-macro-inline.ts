import { Injectable } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";
import { randomUUID } from "node:crypto";

import type {
  InlineMacroExecutionRequestBody,
  MacroExecutionResponse,
} from "@repo/api/domains/macro/macro.schema";

import type { Result } from "../../../../common/utils/fp-utils";
import { AppError, failure, success } from "../../../../common/utils/fp-utils";
import { MacroSandboxService } from "../../services/macro-sandbox.service";

@Injectable()
export class ExecuteMacroInlineUseCase {
  constructor(private readonly sandbox: MacroSandboxService) {}

  async execute({
    language,
    code,
    data,
    context,
    timeout = 30,
  }: InlineMacroExecutionRequestBody): Promise<Result<MacroExecutionResponse>> {
    const id = randomUUID();
    const run = await this.sandbox.run(
      { id, name: "Inline macro", language, code },
      id,
      [{ id: "single", data, context }],
      timeout,
      "inline",
    );
    if (run.payloadTooLarge) {
      return failure(
        new AppError(
          "Macro payload exceeds the 6 MiB sandbox limit",
          "PAYLOAD_TOO_LARGE",
          StatusCodes.REQUEST_TOO_LONG,
        ),
      );
    }
    const { id: _itemId, ...result } = run.results[0];
    return success(result);
  }
}
