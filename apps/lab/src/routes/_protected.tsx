import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";

import { AuthenticatedLayout } from "../components/authenticated-layout.tsx";
import { safeReturnTo } from "../modules/identity/core/rules/auth-policy.ts";
import {
  getOpenProposalsAvailability,
  getSession,
} from "../modules/identity/presentation/auth.functions.ts";
import { getSeedsAvailability } from "../modules/seeds/presentation/seeds.functions.ts";
import { getTelemetryAvailability } from "../modules/telemetry/presentation/telemetry.functions.ts";
export const Route = createFileRoute("/_protected")({
  beforeLoad: async ({ location }) => {
    const session = await getSession();
    if (!session)
      throw redirect({
        to: "/login",
        search: { redirect: location.href, error: "" },
      });
    const seedPath = location.pathname === "/seeds" || location.pathname.startsWith("/seeds/");
    if (session.needsTerms) {
      if (seedPath)
        throw redirect({
          to: "/terms",
          search: { redirect: safeReturnTo(location.href) },
        });
      throw redirect({ to: "/terms" });
    }
    const equipmentEnabled = session.user.accessStatus === "approved";
    const proposalPath =
      location.pathname === "/proposals" || location.pathname.startsWith("/proposals/");
    if (!equipmentEnabled && !seedPath && !proposalPath) throw redirect({ to: "/access" });
    const proposalsEnabled = !equipmentEnabled && (await getOpenProposalsAvailability());
    if (!equipmentEnabled && !seedPath && !(proposalsEnabled && proposalPath))
      throw redirect({ to: "/access" });
    const [telemetry, seedsEnabled] = await Promise.all([
      equipmentEnabled
        ? getTelemetryAvailability()
        : Promise.resolve({ enabled: false, message: null }),
      getSeedsAvailability().catch(() => false),
    ]);
    return {
      session,
      telemetry,
      seedsEnabled,
      equipmentEnabled,
      proposalsEnabled,
    };
  },
  component: ProtectedLayout,
});
function ProtectedLayout() {
  const { session, telemetry, seedsEnabled, equipmentEnabled, proposalsEnabled } =
    Route.useRouteContext();
  return (
    <AuthenticatedLayout
      session={session}
      telemetry={telemetry}
      seedsEnabled={seedsEnabled}
      equipmentEnabled={equipmentEnabled}
      proposalsEnabled={proposalsEnabled}
    >
      <Outlet />
    </AuthenticatedLayout>
  );
}
