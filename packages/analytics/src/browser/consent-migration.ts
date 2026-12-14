import { identityStorage, storeCookie, values, writeConsent } from "./consent.ts";
import type { ConsentCookie, IdentityScope } from "./consent.ts";

// Keep migration for at least 365 days after the shared banner reaches production.
// An unvisited browser can still carry a host-only decline for that entire period.
export function migrateLegacyConsent(cookie: ConsentCookie, key: string) {
  const header = document.cookie;
  const legacy = ["equipment_analytics_consent", "jii_cookie_consent"];
  const storage = "__ph_opt_in_out_" + key;
  const choices = legacy.flatMap((name) => values(header, name));
  try {
    choices.push(localStorage.getItem(storage) ?? "");
    // The SDK imports a same-named local value into an empty cookie store on init.
    localStorage.removeItem(cookie.name);
  } catch {
    /* Storage can be blocked independently of cookies. */
  }
  if (choices.includes("rejected") || choices.includes("0")) {
    writeConsent("declined", cookie);
    if (!values(document.cookie, cookie.name).includes("0")) return;
  }
  for (const name of [...legacy, "equipment_analytics_consent_out_at"]) {
    if (values(header, name).length) storeCookie({ name, secure: cookie.secure }, "");
  }
  try {
    localStorage.removeItem(storage);
    localStorage.removeItem(storage + "_out_at");
  } catch {
    /* No accessible legacy store. */
  }
}

export function clearAnalyticsStorage(cookie: ConsentCookie, key: string, options: IdentityScope) {
  const { prefix, cookieName: identity, shared } = identityStorage(options, key);
  storeCookie(
    { name: identity, secure: cookie.secure, domain: shared ? cookie.domain : undefined },
    "",
  );
  for (const kind of ["sessionStorage", "localStorage"] as const) {
    try {
      const storage = window[kind];
      for (const name of Object.keys(storage)) {
        if (
          name === identity ||
          name.startsWith(prefix + "_") ||
          name === "_postHogToolbarParams" ||
          name === "ph_debug" ||
          name.startsWith("ph_replay_pending_buffer_")
        )
          storage.removeItem(name);
      }
    } catch {
      /* Disabled storage. */
    }
  }
}
