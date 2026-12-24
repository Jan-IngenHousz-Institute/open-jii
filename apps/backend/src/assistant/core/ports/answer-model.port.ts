import type { AssistantEffort, AssistantModel, TokenUsage } from "../assistant-models";

export const ANSWER_MODEL = Symbol("ASSISTANT_ANSWER_MODEL");

export interface AnswerMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AnswerRequest {
  turnId: string;
  userId: string;
  organizationId: string | null;
  model: AssistantModel;
  effort: AssistantEffort;
  messages: AnswerMessage[];
  signal: AbortSignal;
  /** Asked directly before each call to the provider. Unless it says yes, nothing may be sent. */
  confirmSend: () => Promise<boolean>;
}

export type AnswerChunk =
  | { type: "text"; text: string }
  /** What one finished call to the provider used. */
  | { type: "usage"; usage: TokenUsage };

/** Says why the provider gave no complete answer, and nothing the provider said. */
export class AnswerModelError extends Error {
  constructor(
    readonly reason: "provider_error" | "provider_refused" | "answer_too_long",
    /** The HTTP status of the provider's last reply, if there was one. */
    readonly status: number | null = null,
  ) {
    super(reason);
  }
}

export interface AnswerModel {
  /** Throws an `AnswerModelError` when the provider fails. Ends the request once it is left. */
  answer(request: AnswerRequest): AsyncIterable<AnswerChunk>;
}
