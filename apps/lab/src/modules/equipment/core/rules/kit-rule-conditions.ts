import { defaultKitRules } from "../models/kit-rule";
export function fixedContinuousGuard(key: string) {
	return defaultKitRules.find((rule) => rule.key === key)?.requiresContinuous;
}
