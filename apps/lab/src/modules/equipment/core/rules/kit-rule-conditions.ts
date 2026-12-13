import { defaultKitRules } from "../models/kit-rule.ts";
export function fixedContinuousGuard(key: string) {
  return defaultKitRules.find((rule) => rule.key === key)?.requiresContinuous;
}
