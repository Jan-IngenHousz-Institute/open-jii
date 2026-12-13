export const CONSENT_COOKIE = "equipment_analytics_consent";
export const CONSENT_MAX_AGE = 180 * 24 * 60 * 60;
export type AnalyticsConsent = "accepted" | "declined" | "pending";

export function readConsent(cookies: string): AnalyticsConsent {
  const value = cookies
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${CONSENT_COOKIE}=`))
    ?.slice(CONSENT_COOKIE.length + 1);
  return value === "1" ? "accepted" : value === "0" ? "declined" : "pending";
}

export function consentCookie(accepted: boolean, secure: boolean) {
  return `${CONSENT_COOKIE}=${accepted ? "1" : "0"}; Max-Age=${CONSENT_MAX_AGE}; Path=/; SameSite=Lax${secure ? "; Secure" : ""}`;
}
