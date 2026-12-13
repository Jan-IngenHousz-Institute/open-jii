export function openAccessEnabled(
	environment: Record<string, string | undefined> = process.env,
) {
	return environment.OPEN_ACCESS === "true";
}
