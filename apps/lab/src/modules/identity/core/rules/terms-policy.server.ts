/** Only explicit false disables the gate; missing or malformed settings stay on. */
export function termsAcceptanceRequired(
  environment: Record<string, string | undefined> = process.env,
) {
  return environment.TERMS_ACCEPTANCE_REQUIRED !== "false";
}
