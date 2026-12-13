import { createFileRoute } from "@tanstack/react-router";

import { Dashboard } from "../../components/dashboard.tsx";
import { registerQuery } from "../../modules/equipment/presentation/register-query.ts";
import { requestsQuery } from "../../modules/equipment/presentation/requests-query.ts";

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
