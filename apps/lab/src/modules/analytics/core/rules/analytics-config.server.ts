export function publicAnalyticsConfig(
	environment: Record<string, string | undefined>,
) {
	const key = environment.POSTHOG_KEY?.trim() || "";
	// Only project tokens are public. Never serialize personal or secret API keys.
	return { posthogKey: /^phc_[a-zA-Z0-9_-]{1,256}$/.test(key) ? key : "" };
}
