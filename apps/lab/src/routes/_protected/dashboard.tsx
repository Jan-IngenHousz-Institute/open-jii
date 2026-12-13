import { createFileRoute } from "@tanstack/react-router";
import { Dashboard } from "../../components/dashboard";
import { registerQuery } from "../../modules/equipment/presentation/register-query";
import { requestsQuery } from "../../modules/equipment/presentation/requests-query";

export const Route = createFileRoute("/_protected/dashboard")({
	loader: async ({ context }) => {
		await Promise.all([
			context.queryClient.ensureQueryData(registerQuery),
			context.queryClient.ensureQueryData(requestsQuery),
		]);
	},
	component: DashboardPage,
});

function DashboardPage() {
	const { telemetry } = Route.useRouteContext();
	return <Dashboard telemetry={telemetry} />;
}
