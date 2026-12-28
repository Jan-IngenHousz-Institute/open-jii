import type { FeatureFlagKey, FlagUser } from "@repo/analytics";

export const ANALYTICS_PORT = Symbol("ASSISTANT_ANALYTICS_PORT");

export interface AnalyticsPort {
  isFeatureFlagEnabled(flagKey: FeatureFlagKey, user: FlagUser): Promise<boolean>;
  readEnvironmentFeatureFlag(
    flagKey: FeatureFlagKey,
  ): Promise<{ isEnabled: boolean; payload?: unknown }>;
}
