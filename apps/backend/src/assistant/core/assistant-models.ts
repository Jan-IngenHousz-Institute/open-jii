/** Every model an operator can choose, with its price in US dollars per million tokens. */
export const ASSISTANT_MODELS = {
  // Databricks list prices of 24 December 2026, at 0.07 USD per DBU plus 10% for Europe.
  "gpt-6-1-terra": { input: 1.1, cachedInput: 0.055, output: 5.5 },
  "gpt-6-3-astra": { input: 8.8, cachedInput: 0.44, output: 44 },
} as const;

export type AssistantModel = keyof typeof ASSISTANT_MODELS;

export const ASSISTANT_EFFORTS = ["low", "medium", "high"] as const;

export type AssistantEffort = (typeof ASSISTANT_EFFORTS)[number];

export interface TokenUsage {
  /** Includes the cached ones. */
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export function costMicroUsd(model: AssistantModel, usage: TokenUsage): number {
  const price = ASSISTANT_MODELS[model];
  return Math.ceil(
    (usage.inputTokens - usage.cachedInputTokens) * price.input +
      usage.cachedInputTokens * price.cachedInput +
      usage.outputTokens * price.output,
  );
}
