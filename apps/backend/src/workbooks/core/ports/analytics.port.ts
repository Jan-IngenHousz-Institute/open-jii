import type { FeatureFlagKey, FlagUser } from "@repo/analytics";

export const ANALYTICS_PORT = Symbol("WORKBOOK_ANALYTICS_PORT");

export interface AnalyticsPort {
  isFeatureFlagEnabled(flagKey: FeatureFlagKey, user: FlagUser): Promise<boolean>;
}
