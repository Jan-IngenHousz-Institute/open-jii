import { safeReturnTo } from "../core/rules/auth-policy.ts";

export async function continueWithOpenjii(redirect: string, returning = false, state = "") {
  const response = await fetch("/api/auth/sign-in/openjii", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      redirect: safeReturnTo(redirect),
      returning,
      state,
    }),
  });
  const result: unknown = await response.json().catch(() => null);
  if (
    !response.ok ||
    !result ||
    typeof result !== "object" ||
    !("url" in result) ||
    typeof result.url !== "string"
  )
    throw new Error(
      result &&
        typeof result === "object" &&
        "message" in result &&
        typeof result.message === "string"
        ? result.message
        : "openJII sign-in could not be completed. Please try again.",
    );
  window.location.assign(result.url);
}
