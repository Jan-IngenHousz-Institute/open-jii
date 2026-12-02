import type { FeatureFlagKey, FlagUser } from "@repo/analytics";

export const ANALYTICS_PORT = Symbol("METRICS_ANALYTICS_PORT");

/** Feature flags for the metrics reads: platform-wide ones no user makes, and an experiment's own. */
export interface AnalyticsPort {
  /** After the first answer, the last one while a lapsed one refreshes, so a read does not wait. */
  isEnvironmentFeatureFlagEnabled(flagKey: FeatureFlagKey): Promise<boolean>;

  isFeatureFlagEnabled(flagKey: FeatureFlagKey, user: FlagUser): Promise<boolean>;
}
