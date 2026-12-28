import type { AssistantEffort, AssistantModel, TokenUsage } from "../assistant-models";

export const ANSWER_MODEL = Symbol("ASSISTANT_ANSWER_MODEL");

export interface AnswerMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface AnswerTool {
  name: string;
  description: string;
  /** A JSON Schema. The input is not checked against it. */
  inputSchema: Record<string, unknown>;
  /** What the model reads next. Never throws. */
  run: (input: unknown) => Promise<string>;
}

export interface AnswerRequest {
  turnId: string;
  userId: string;
  organizationId: string | null;
  model: AssistantModel;
  effort: AssistantEffort;
  messages: AnswerMessage[];
  tools: AnswerTool[];
  /** The calls to the provider that are left. The last one has to answer without a tool. */
  maxCalls: number;
  signal: AbortSignal;
  /**
   * Asked directly before each call to the provider, with the length of what it would send. Unless
   * it says yes, nothing may be sent.
   */
  confirmSend: (characters: number) => Promise<boolean>;
  /** Told what each call used as soon as it finished, before any tool runs. */
  onUsage: (usage: TokenUsage) => void;
}

/** One question with an answer of a fixed shape. */
export interface DecisionRequest
  extends Pick<
    AnswerRequest,
    | "turnId"
    | "userId"
    | "organizationId"
    | "model"
    | "effort"
    | "signal"
    | "confirmSend"
    | "onUsage"
  > {
  instructions: string;
  input: string;
  /** The JSON Schema that the answer has to fit. */
  schema: Record<string, unknown>;
}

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
  /**
   * The pieces of the text. Runs one tool at a time. Throws an `AnswerModelError` when the provider
   * fails. Ends the request once it is left.
   */
  answer(request: AnswerRequest): AsyncIterable<string>;

  /** Asks once, without tools. Throws an `AnswerModelError` when the provider gives no answer. */
  decide(request: DecisionRequest): Promise<unknown>;
}
