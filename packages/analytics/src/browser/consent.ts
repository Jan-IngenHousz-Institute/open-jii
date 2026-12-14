export type Environment = "prod" | "dev" | "local";
export type AnalyticsConsent = "accepted" | "declined" | "pending";
export interface ConsentCookie {
  name: string;
  domain?: string;
  secure: boolean;
}

export interface IdentityScope {
  environment: Environment;
  service: "web" | "lab";
}

// Only the choice is shared. Two independent SDKs can overwrite each other's
// anonymous and signed-in identities if they write the same parent cookie.
export function identityScope({ environment, service }: IdentityScope) {
  const name =
    service === "lab" ? "lab_" + environment : environment === "prod" ? undefined : environment;
  return { name, shared: service === "web" && environment !== "local" };
}

export function identityStorage(options: IdentityScope, key: string) {
  const { name, shared } = identityScope(options);
  const prefix = "ph_" + (name ?? key);
  return { prefix, shared, cookieName: name ? prefix : prefix + "_posthog" };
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

export function acceptanceName(cookie: ConsentCookie) {
  return cookie.name + "_accepted_at";
}

// The marker invalidates stale identities. It never grants consent.
export function acceptanceTime(cookie: ConsentCookie) {
  const times = values(document.cookie, acceptanceName(cookie));
  return times.length === 1 && /^\d+$/.test(times[0]) ? times[0] : undefined;
}

export function writeConsent(choice: Exclude<AnalyticsConsent, "pending">, cookie: ConsentCookie) {
  const marker = { ...cookie, name: acceptanceName(cookie) };
  if (choice === "accepted") {
    if (readConsent(document.cookie, cookie.name) === "accepted" && acceptanceTime(cookie)) return;
    storeCookie(cookie, "1");
    // A withdrawal or cookie deletion and a new choice can fall in the same second.
    if (readConsent(document.cookie, cookie.name) === "accepted")
      storeCookie(marker, String(Date.now()));
  } else {
    storeCookie(cookie, "0");
    storeCookie(marker, "");
    storeCookie({ ...cookie, name: cookie.name + "_out_at" }, String(Date.now()));
  }
}
