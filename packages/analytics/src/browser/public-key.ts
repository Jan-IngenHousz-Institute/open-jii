export function publicAnalyticsKey(env: Record<string, string | undefined>) {
  const key = env.POSTHOG_KEY?.trim() ?? "";
  return /^phc_(?!0000)[a-zA-Z0-9_-]{1,256}$/.test(key) ? key : "";
}
