import { Injectable, Logger } from "@nestjs/common";
import { StatusCodes } from "http-status-codes";
import { randomUUID } from "node:crypto";

import type {
  InlineMacroExecutionRequestBody,
  MacroExecutionResponse,
} from "@repo/api/domains/macro/macro.schema";
import { normalizeMacroInput } from "@repo/api/transforms/normalize-macro-input";

import type { Result } from "../../../../common/utils/fp-utils";
import { AppError, failure, success } from "../../../../common/utils/fp-utils";
import { MacroSandboxService } from "../../services/macro-sandbox.service";

@Injectable()
export class ExecuteMacroInlineUseCase {
  private readonly logger = new Logger(ExecuteMacroInlineUseCase.name);
  private readonly inFlight = new Map<string, number>();
  private static readonly MAX_CONCURRENT_PER_USER = 2;

  constructor(private readonly sandbox: MacroSandboxService) {}

  async execute(
    userId: string,
    request: InlineMacroExecutionRequestBody,
  ): Promise<Result<MacroExecutionResponse>> {
    const active = this.inFlight.get(userId) ?? 0;
    if (active >= ExecuteMacroInlineUseCase.MAX_CONCURRENT_PER_USER) {
      return failure(
        AppError.tooManyRequests(
          "Wait for an inline macro run to finish before starting another.",
          "TOO_MANY_REQUESTS",
          { userId },
        ),
      );
    }
    this.inFlight.set(userId, active + 1);
    try {
      return await this.run(userId, request);
    } finally {
      const remaining = (this.inFlight.get(userId) ?? 1) - 1;
      if (remaining === 0) this.inFlight.delete(userId);
      else this.inFlight.set(userId, remaining);
    }
  }

  private async run(
    userId: string,
    { language, code, data, context, timeout = 30 }: InlineMacroExecutionRequestBody,
  ): Promise<Result<MacroExecutionResponse>> {
    const items = [{ id: "single", data, context }];
    // An empty envelope returns locally, before the sandbox checks dispatch size.
    // Its context stays unprojected, so measure the submitted item as-is.
    if (
      !normalizeMacroInput(data).ok &&
      Buffer.byteLength(JSON.stringify({ script: code, timeout, items })) > 6 * 1024 * 1024
    ) {
      return this.payloadTooLarge();
    }
    const id = randomUUID();
    const run = await this.sandbox.run(
      { id, name: "Inline macro", language, code },
      id,
      items,
      timeout,
      "inline",
    );
    if (run.payloadTooLarge) return this.payloadTooLarge();
    const { id: _itemId, ...result } = run.results[0];
    this.logger.log({
      msg: "Inline macro executed",
      operation: "executeMacroInline",
      userId,
      language,
      codeHash: result.codeHash,
      decodedBytes: Buffer.byteLength(code, "base64"),
    });
    return success(result);
  }

  private payloadTooLarge(): Result<MacroExecutionResponse> {
    return failure(
      new AppError(
        "Macro payload exceeds the 6 MiB sandbox limit",
        "PAYLOAD_TOO_LARGE",
        StatusCodes.REQUEST_TOO_LONG,
      ),
    );
  }
}
