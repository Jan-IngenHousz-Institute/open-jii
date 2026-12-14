import { Inject, Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";

import type {
  MacroBatchExecutionItem,
  MacroBatchExecutionResultItem,
} from "@repo/api/domains/macro/macro.schema";
import { restoreMacroInputInContext } from "@repo/api/transforms/macro-context-ref";
import { normalizeMacroInput } from "@repo/api/transforms/normalize-macro-input";

import { ErrorCodes } from "../../../common/utils/error-codes";
import type {
  LambdaExecutionPayload,
  LambdaExecutionResultItem,
  MacroRunOutcome,
} from "../../core/models/macro-execution.model";
import {
  emptyEnvelopeError,
  LambdaExecutionResponseSchema,
} from "../../core/models/macro-execution.model";
import type { MacroScript } from "../../core/models/macro.model";
import { LAMBDA_PORT, LambdaPort } from "../../core/ports/lambda.port";

type CodeSource = NonNullable<MacroBatchExecutionResultItem["codeSource"]>;
type MacroItems = Pick<MacroBatchExecutionItem, "id" | "data" | "context">[];

interface NormalizedItem {
  item: MacroItems[number];
  normalized: ReturnType<typeof normalizeMacroInput>;
}

/**
 * Runs one macro script over its items in the sandbox Lambda. Never throws: an
 * empty measurement envelope fails only its own item, and a failed invocation
 * fails only the items it carried. Results come back in item order.
 */
@Injectable()
export class MacroSandboxService {
  private readonly logger = new Logger(MacroSandboxService.name);

  // Lambda refuses a synchronous request over 6 MB. Restoring each item's
  // context can copy its measurement a second time, so the limit is checked on
  // the payload as sent, not on the request this service received.
  private static readonly MAX_INVOCATION_BYTES = 6 * 1024 * 1024;

  constructor(@Inject(LAMBDA_PORT) private readonly lambdaPort: LambdaPort) {}

  async run(
    macro: MacroScript,
    macroId: string,
    items: MacroItems,
    timeout: number,
    codeSource: CodeSource = "saved",
  ): Promise<MacroRunOutcome> {
    const diagnosticId = codeSource === "inline" ? "inline" : macroId;
    const normalizedItems = this.normalize(diagnosticId, items);
    const validItems = normalizedItems.flatMap(({ item, normalized }) =>
      normalized.ok ? [{ item, data: normalized.value }] : [],
    );

    if (validItems.length === 0) {
      // Only inline requests enforce the size limit even without a dispatch.
      if (
        codeSource === "inline" &&
        Buffer.byteLength(JSON.stringify({ script: macro.code, timeout, items })) >
          MacroSandboxService.MAX_INVOCATION_BYTES
      ) {
        return { dispatchAttempted: false, results: [], payloadTooLarge: true };
      }
      return {
        dispatchAttempted: false,
        results: this.assemble(macro, macroId, codeSource, normalizedItems, []),
      };
    }

    const payloadItems = validItems.map(({ item, data }) => ({
      id: item.id,
      data,
      // A mobile upload leaves a marker where ctx held this same measurement;
      // macro code must still see the value it saw at capture time.
      context: item.context ? restoreMacroInputInContext(item.context, item.data) : item.context,
    }));

    if (codeSource === "inline" && this.exceedsInlineLimit(macro.code, timeout, payloadItems[0])) {
      return { dispatchAttempted: false, results: [], payloadTooLarge: true };
    }

    // Together, so a split group still finishes within one Lambda timeout, which
    // is all the caller's request allows. The Lambda client retries a throttled one.
    const outcomes = await Promise.all(
      this.chunkByInvocationBytes(macro.code, timeout, payloadItems).map((chunk) =>
        this.invokeChunk(macro, diagnosticId, chunk, timeout),
      ),
    );
    const errors = outcomes.flatMap((outcome) => (outcome.error ? [outcome.error] : []));

    return {
      dispatchAttempted: outcomes.some((outcome) => outcome.dispatchAttempted),
      results: this.assemble(
        macro,
        macroId,
        codeSource,
        normalizedItems,
        outcomes.flatMap((outcome) => outcome.results),
      ),
      ...(errors.length > 0 ? { error: errors.join("; ") } : {}),
    };
  }

  /**
   * Normalizes every item exactly once. Empty recognized envelopes fail
   * locally and never reach Lambda; only valid siblings are invoked.
   */
  private normalize(macroId: string, items: MacroItems): NormalizedItem[] {
    return items.map((item) => {
      const normalized = normalizeMacroInput(item.data);
      if (normalized.ok && normalized.warning) {
        this.logger.warn({
          msg: "Macro input projection discarded additional entries",
          operation: "executeMacro",
          macroId,
          itemId: item.id,
          warning: normalized.warning,
          source: normalized.source,
          sourceCount: normalized.sourceCount,
          discardedCount: normalized.discardedCount,
        });
      }
      return { item, normalized };
    });
  }

  /**
   * Merges local failures and Lambda results back into item order. Result IDs
   * come from the original item at each position because request item IDs may
   * be duplicated or empty, so positional (not ID) matching is the only safe merge.
   */
  private assemble(
    macro: MacroScript,
    macroId: string,
    codeSource: CodeSource,
    normalizedItems: NormalizedItem[],
    validResults: LambdaExecutionResultItem[],
  ): MacroBatchExecutionResultItem[] {
    const revision = {
      codeSource,
      codeHash: createHash("sha256").update(macro.code, "base64").digest("hex"),
      ...(macro.updatedAt && { updatedAt: macro.updatedAt.toISOString() }),
    };
    let validIndex = 0;
    return normalizedItems.map(({ item, normalized }): MacroBatchExecutionResultItem => {
      const identity = { id: item.id, macro_id: macroId, ...revision };
      if (!normalized.ok) {
        const error = emptyEnvelopeError(normalized.source);
        return { ...identity, success: false, error, message: error, errorKind: "missing_input" };
      }

      const result = validResults[validIndex++];
      if (result.success) return { ...identity, success: true, output: result.output };

      const error = result.error?.trim() ? result.error : "Macro execution failed";
      const errorKind = result.errorKind ?? "runtime_error";
      const failure: MacroBatchExecutionResultItem = {
        ...identity,
        success: false,
        error,
        message: error,
        errorKind,
      };
      const data = normalized.value;
      if (data !== null && typeof data === "object" && !Array.isArray(data)) {
        failure.availableInputKeys = Object.keys(data);
        if (
          errorKind === "missing_input" &&
          result.missingKey !== undefined &&
          !Object.hasOwn(data, result.missingKey)
        ) {
          failure.missingKey = result.missingKey;
        }
      }
      return failure;
    });
  }

  private exceedsInlineLimit(
    script: string,
    timeout: number,
    item: LambdaExecutionPayload["items"][number],
  ): boolean {
    // Each restored context reference can repeat the entire measurement. Count
    // entries separately so an oversized request never builds that full string.
    const empty = { ...item, context: item.context ? {} : undefined };
    let bytes = Buffer.byteLength(JSON.stringify({ script, timeout, items: [empty] }));
    if (bytes > MacroSandboxService.MAX_INVOCATION_BYTES) return true;
    let comma = 0;
    for (const [key, value] of Object.entries(item.context ?? {})) {
      bytes += Buffer.byteLength(JSON.stringify({ [key]: value })) - 2 + comma;
      if (bytes > MacroSandboxService.MAX_INVOCATION_BYTES) return true;
      comma = 1;
    }
    return false;
  }

  /**
   * Splits a group's items into invocations under Lambda's request limit,
   * measured the way the Lambda service encodes the payload. An item over the
   * limit on its own still goes alone, so Lambda refuses that item and not its
   * siblings.
   */
  private chunkByInvocationBytes(
    script: string,
    timeout: number,
    items: LambdaExecutionPayload["items"],
  ): LambdaExecutionPayload["items"][] {
    const envelopeBytes = Buffer.byteLength(JSON.stringify({ script, items: [], timeout }));
    const chunks: LambdaExecutionPayload["items"][] = [];
    let chunk: LambdaExecutionPayload["items"] = [];
    let chunkBytes = envelopeBytes;

    for (const item of items) {
      // The comma joining this item to the one before it is part of the body.
      const itemBytes = Buffer.byteLength(JSON.stringify(item)) + 1;
      const isFull =
        chunk.length > 0 && chunkBytes + itemBytes > MacroSandboxService.MAX_INVOCATION_BYTES;

      if (isFull) {
        chunks.push(chunk);
        chunk = [];
        chunkBytes = envelopeBytes;
      }

      chunk.push(item);
      chunkBytes += itemBytes;
    }

    if (chunk.length > 0) {
      chunks.push(chunk);
    }
    return chunks;
  }

  /**
   * Invokes the sandbox for one chunk and maps its results. Never throws; a
   * failed invocation fails only the items it carried.
   */
  private async invokeChunk(
    macro: MacroScript,
    macroId: string,
    items: LambdaExecutionPayload["items"],
    timeout: number,
  ): Promise<{ dispatchAttempted: boolean; results: LambdaExecutionResultItem[]; error?: string }> {
    const logContext = {
      operation: "executeMacro",
      macroId,
      language: macro.language,
      itemCount: items.length,
    };
    let stage = "configuration";
    const failAll = (
      errorMsg: string,
      errorKind: MacroBatchExecutionResultItem["errorKind"] = "invocation_failed",
    ) => ({
      dispatchAttempted: stage === "invocation",
      results: items.map(({ id }) => ({
        id,
        success: false,
        error: errorMsg,
        errorKind,
      })),
      error: `Macro ${macro.name} (${macroId}): ${errorMsg}`,
    });

    const payload: LambdaExecutionPayload = { script: macro.code, items, timeout };
    let lambdaResult: Awaited<ReturnType<LambdaPort["invokeLambda"]>>;
    try {
      const functionName = this.lambdaPort.getFunctionNameForLanguage(macro.language);
      stage = "invocation";
      lambdaResult = await this.lambdaPort.invokeLambda(functionName, payload);
    } catch (error) {
      const decodeFailure =
        error instanceof SyntaxError ||
        (error instanceof Error && error.cause instanceof SyntaxError);
      this.logger.error({
        ...logContext,
        msg: "Lambda invocation failed",
        stage,
        cause: decodeFailure ? "Could not decode Lambda response" : "Unexpected Lambda error",
      });
      return failAll("Could not invoke the macro sandbox");
    }

    if (lambdaResult.isFailure()) {
      const decodeCode: string = ErrorCodes.AWS_LAMBDA_DECODE_FAILED;
      const awsCode: string = ErrorCodes.AWS_OPERATION_FAILED;
      const code = lambdaResult.error.code;
      const decodeFailure = code === decodeCode;
      this.logger.error({
        ...logContext,
        msg: "Lambda invocation failed",
        stage: decodeFailure ? "decoding" : stage,
        errorCode: decodeFailure || code === awsCode ? code : ErrorCodes.MACRO_EXECUTION_FAILED,
      });
      return failAll(
        decodeFailure
          ? "The macro sandbox returned an unreadable response"
          : "Could not reach the macro sandbox",
      );
    }

    const parseResult = LambdaExecutionResponseSchema.safeParse(lambdaResult.value.payload);
    if (!parseResult.success) {
      this.logger.error({
        ...logContext,
        msg: "Invalid Lambda response payload",
        issues: parseResult.error.issues.map(({ code, path }) => ({ code, path })),
      });
      return failAll("Invalid Lambda response payload");
    }

    const lambdaResponse = parseResult.data;

    if (lambdaResponse.status === "error") {
      const details = lambdaResponse.errors?.filter((text) => text.trim()).join("; ");
      const message = details?.length ? details : "Lambda execution failed";
      const errorKind =
        message === "Execution timed out"
          ? "timeout"
          : (lambdaResponse.errorKind ?? "invocation_failed");
      // Handler messages can quote source text or measurement values.
      this.logger.error({
        ...logContext,
        msg: "Lambda execution returned error status",
        errorKind,
        errorCount: lambdaResponse.errors?.length ?? 0,
      });
      return failAll(message, errorKind);
    }

    // The sandbox returns one result per item, in order, echoing each request
    // ID. A count or per-position ID mismatch fails the whole chunk safely
    // (position stays authoritative; ID equality is only a check, compatible
    // with duplicate/empty IDs). Length is checked first.
    const lambdaResults = lambdaResponse.results;
    const mismatch =
      lambdaResults.length !== items.length ||
      items.some(({ id }, index) => lambdaResults[index].id !== id);

    if (mismatch) {
      this.logger.error({
        ...logContext,
        msg: "Lambda response did not match the requested items",
        resultCount: lambdaResults.length,
      });
      return failAll(
        items.length === 1 && lambdaResults.length === 0
          ? "No result returned from Lambda"
          : "Lambda response did not match the requested items",
      );
    }

    return { dispatchAttempted: true, results: lambdaResults };
  }
}
