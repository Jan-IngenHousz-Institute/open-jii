/**
 * Feature flag configuration
 * Defines all available feature flags and their default values
 */
export const FEATURE_FLAGS = {
  MULTI_LANGUAGE: "multi-language",
  PROTOCOL_VALIDATION_AS_WARNING: "protocol-validation-as-warning",
  PROTOCOL_DELETION: "protocol-deletion",
  EXPERIMENT_DELETION: "experiment-deletion",
  MACRO_DELETION: "macro-deletion",
  WORKBOOK_DELETION: "workbook-deletion",
  // The PostHog key is the one that once hid the device registry; it was kept there when
  // the registry shipped and now hides device calibration instead.
  CALIBRATION: "iot-devices",
  EXTERNAL_AGENT_ACCESS: "external-agent-access",
  // Every read the serving store answers, switched together so a page never mixes the store's
  // columns with the warehouse's cells. The platform metrics, which no user reads, follow it under a
  // condition on `environment`.
  STORE_EXPERIMENT_READS: "store-experiment-reads",
  // Ask openJII, the in-app assistant. Every /api/v1/assistant route checks it for the caller.
  RESEARCH_ASSISTANT: "research-assistant",
  // Whether Ask openJII answers new questions, checked for the environment. Its payload holds the
  // model, effort and daily questions.
  ASSISTANT_ANSWERS: "assistant-answers",
} as const;

export type FeatureFlagKey = (typeof FEATURE_FLAGS)[keyof typeof FEATURE_FLAGS];

/**
 * Default values for feature flags when analytics service is unavailable
 * Use conservative defaults (features disabled) for safety
 */
export const FEATURE_FLAG_DEFAULTS: Record<FeatureFlagKey, boolean> = {
  [FEATURE_FLAGS.MULTI_LANGUAGE]: false, // Default to single language
  [FEATURE_FLAGS.PROTOCOL_VALIDATION_AS_WARNING]: true, // Default to warnings enabled
  [FEATURE_FLAGS.PROTOCOL_DELETION]: false, // Default to disabled for safety
  [FEATURE_FLAGS.EXPERIMENT_DELETION]: false, // Default to disabled for safety
  [FEATURE_FLAGS.MACRO_DELETION]: false, // Default to disabled for safety
  [FEATURE_FLAGS.WORKBOOK_DELETION]: false, // Default to disabled for safety
  [FEATURE_FLAGS.CALIBRATION]: false, // Hidden until targeted in PostHog
  [FEATURE_FLAGS.EXTERNAL_AGENT_ACCESS]: false,
  [FEATURE_FLAGS.STORE_EXPERIMENT_READS]: false, // The warehouse until a clean comparison
  [FEATURE_FLAGS.RESEARCH_ASSISTANT]: false, // Hidden until targeted in PostHog
  [FEATURE_FLAGS.ASSISTANT_ANSWERS]: false, // Paused until switched on in PostHog
};

/** The signed-in user a flag is evaluated for. */
export interface FlagUser {
  id: string;
  email: string;
}

/**
 * Person properties sent with every flag evaluation for a signed-in user. PostHog evaluates with
 * them without storing them, so a condition on an organization matches even before the user has a
 * PostHog person. "is any of" never matches a multi-valued property, so the organization ids are
 * one comma-joined string matched with "contains"; uuids are fixed length, so one cannot match
 * inside another. Dev and production share one PostHog project, so the environment goes too, and a
 * condition on it reaches every user of that environment. Without an email, the rest still goes.
 */
export function flagPersonProperties(user: {
  email?: string;
  organizationIds: readonly string[];
  environment: string;
}):
  | { email: string; organization_ids: string; environment: string }
  | { organization_ids: string; environment: string } {
  const organization_ids = user.organizationIds.join(",");
  const { environment } = user;
  return user.email
    ? { email: user.email, organization_ids, environment }
    : { organization_ids, environment };
}
