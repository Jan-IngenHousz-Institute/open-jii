export type Environment = "prod" | "dev" | "local";
export type AnalyticsConsent = "accepted" | "declined" | "pending";
export interface ConsentCookie {
  name: string;
  domain?: string;
  secure: boolean;
}

export function consentCookieName(environment: Environment) {
  return "openjii_analytics_consent" + (environment === "prod" ? "" : "_" + environment);
}

export function consentCookie(environment: Environment): ConsentCookie {
  const local = environment === "local";
  return {
    name: consentCookieName(environment),
    domain: local ? undefined : "openjii.org",
    secure: !local || location.protocol === "https:",
  };
}

export function values(header: string, name: string) {
  return header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(name + "="))
    .map((part) => part.slice(name.length + 1));
}

export function readConsent(header: string, name: string): AnalyticsConsent {
  const choices = values(header, name);
  if (choices.includes("0")) return "declined";
  return choices.length === 1 && choices[0] === "1" ? "accepted" : "pending";
}

export function storeCookie({ name, domain, secure }: ConsentCookie, value: string) {
  document.cookie = `${name}=${value}; ${value ? "Max-Age=31536000" : "Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"}; Path=/; SameSite=Lax${domain ? "; Domain=" + domain : ""}${secure ? "; Secure" : ""}`;
}

export function writeConsent(choice: Exclude<AnalyticsConsent, "pending">, cookie: ConsentCookie) {
  storeCookie(cookie, choice === "accepted" ? "1" : "0");
  if (choice === "declined")
    storeCookie({ ...cookie, name: cookie.name + "_out_at" }, String(Date.now()));
}
