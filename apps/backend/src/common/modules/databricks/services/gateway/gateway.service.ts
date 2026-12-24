import { HttpService } from "@nestjs/axios";
import { Injectable, Logger } from "@nestjs/common";
import { isAxiosError } from "axios";
import { setTimeout as delay } from "node:timers/promises";
import type { z } from "zod";

import { answerLimits } from "../../../../utils/answer-limits";
import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, failure, success } from "../../../../utils/fp-utils";
import type { Result } from "../../../../utils/fp-utils";
import { DatabricksAuthService } from "../auth/auth.service";
import { DatabricksConfigService } from "../config/config.service";
import { embeddingsResponseSchema, isRefusal, tagHeader } from "./gateway.types";
import type { RequestTags } from "./gateway.types";

interface RequestOptions {
  timeoutMs?: number;
  /** Ends the request once nobody needs the result any more. */
  signal?: AbortSignal;
  tags?: RequestTags;
}

@Injectable()
export class DatabricksGatewayService {
  private readonly logger = new Logger(DatabricksGatewayService.name);

  public static readonly GATEWAY_ENDPOINT = "/ai-gateway/mlflow/v1";
  // The gateway's name for the endpoint databricks-qwen3-embedding-0-6b, which it refuses by that name.
  public static readonly EMBEDDING_MODEL = "system.ai.qwen3-embedding-0-6b";
  public static readonly EMBEDDING_DIMENSIONS = 1024;
  public static readonly EMBEDDING_BATCH_SIZE = 32;
  public static readonly RETRY_DELAY_MS = 1000;

  constructor(
    private readonly httpService: HttpService,
    private readonly authService: DatabricksAuthService,
    private readonly configService: DatabricksConfigService,
  ) {}

  /** A workspace is always on https. The local example points at a closed http port instead. */
  isConfigured(): boolean {
    return this.configService.getHost().startsWith("https://");
  }

  /** One embedding per text, in the order of the texts. */
  async embed(
    texts: string[],
    {
      timeoutMs = DatabricksConfigService.DEFAULT_REQUEST_TIMEOUT,
      signal,
      tags,
    }: RequestOptions = {},
  ): Promise<Result<number[][]>> {
    const embeddings: number[][] = [];
    for (
      let start = 0;
      start < texts.length;
      start += DatabricksGatewayService.EMBEDDING_BATCH_SIZE
    ) {
      const input = texts.slice(start, start + DatabricksGatewayService.EMBEDDING_BATCH_SIZE);
      const answer = await this.post(
        "/embeddings",
        { model: DatabricksGatewayService.EMBEDDING_MODEL, input },
        embeddingsResponseSchema,
        { timeoutMs, signal, tags },
      );
      if (answer.isFailure()) return answer;

      const batch = new Map(answer.value.data.map((item) => [item.index, item.embedding]));
      for (const index of input.keys()) {
        const embedding = batch.get(index);
        if (embedding?.length !== DatabricksGatewayService.EMBEDDING_DIMENSIONS) {
          return failure(AppError.internal("The gateway did not embed every text"));
        }
        embeddings.push(embedding);
      }
    }
    return success(embeddings);
  }

  private async post<T>(
    path: string,
    body: object,
    schema: z.ZodType<T>,
    { timeoutMs, signal, tags }: RequestOptions & { timeoutMs: number },
  ): Promise<Result<T>> {
    for (let attempt = 1; ; attempt++) {
      const token = await this.authService.getAccessToken();
      if (token.isFailure()) return token;

      const limits = answerLimits(timeoutMs);
      try {
        const response = await this.httpService.axiosRef.post<unknown>(
          `${this.configService.getHost()}${DatabricksGatewayService.GATEWAY_ENDPOINT}${path}`,
          body,
          {
            ...limits,
            headers: { Authorization: `Bearer ${token.value}`, ...(tags && tagHeader(tags)) },
            signal: signal ? AbortSignal.any([limits.signal, signal]) : limits.signal,
          },
        );
        return success(schema.parse(response.data));
      } catch (error) {
        if (signal?.aborted) return failure(AppError.unavailable("The request was cancelled"));
        const status = isAxiosError(error) ? error.response?.status : undefined;
        const isTemporary = status === 429 || (status !== undefined && status >= 500);
        if (isTemporary && attempt === 1) {
          await delay(DatabricksGatewayService.RETRY_DELAY_MS, undefined, { signal }).catch(
            () => undefined,
          );
          continue;
        }

        // The error itself holds the token and the text that was sent, so neither reaches the log.
        this.logger.error({
          msg: "Gateway request failed",
          errorCode: ErrorCodes.DATABRICKS_GATEWAY_FAILED,
          operation: path,
          status,
          reason: isAxiosError(error) ? error.code : "invalid answer",
        });
        return failure(
          isRefusal(status)
            ? AppError.badRequest("The gateway refused the input")
            : AppError.unavailable("The gateway did not answer"),
        );
      }
    }
  }
}
