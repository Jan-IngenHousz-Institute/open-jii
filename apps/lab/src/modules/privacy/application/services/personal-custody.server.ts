import type { personalScope } from "../../infrastructure/repositories/personal-data.repository.server.ts";
export function activeCustodyCount(
	scope: Awaited<ReturnType<typeof personalScope>>,
) {
	return (
		scope.ambiguousCustody +
		scope.allocations.filter((a) => a.status === "active").length
	);
}
