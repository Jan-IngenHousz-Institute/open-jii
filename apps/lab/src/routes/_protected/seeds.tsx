import { createFileRoute, Link, Outlet } from "@tanstack/react-router";

import {
  SeedLabelNavigation,
  SeedLabelQueueProvider,
} from "../../components/seeds/label-queue.tsx";
import { Button } from "../../components/ui/button.tsx";
import { authClient } from "../../modules/identity/presentation/auth-client.ts";
import { seedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";
import { getSeedCollection } from "../../modules/seeds/presentation/seeds.functions.ts";
export const Route = createFileRoute("/_protected/seeds")({
  beforeLoad: async ({ context }) => {
    const seedCollection = await getSeedCollection();
    return {
      seedCollection,
      seedQueryScope: seedQueryScope(context.session.user.id, seedCollection.cacheKey),
    };
  },
  errorComponent: SeedPageError,
  notFoundComponent: () => (
    <main className="space-y-4">
      <h1>Seed record was not found</h1>
      <p>Check the code or return to the collection.</p>
      <Link to="/seeds" className="text-primary underline">
        Seed collection
      </Link>
    </main>
  ),
  component: SeedsLayout,
});
function SeedPageError({ error }: { error: unknown }) {
  const errorMessage = error instanceof Error ? error.message : "";
  const messages = [
    "Connect your openJII account to use Seeds",
    "Sign in to your connected openJII account to use Seeds",
    "openJII is unavailable. Please retry Seeds",
    "Seeds requires current JII organization membership",
    "Seed access expired. Please retry Seeds",
  ];
  const message = messages.includes(errorMessage)
    ? errorMessage
    : "Check your access or try again. Seed details are shown only to authorized collection members.";
  return (
    <main className="space-y-4">
      <h1>Seeds are unavailable</h1>
      <p>{message}</p>
      <div className="flex flex-wrap gap-3">
        {errorMessage === "Connect your openJII account to use Seeds" && (
          <Button asChild>
            <Link to="/account">Connect openJII</Link>
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() =>
            authClient.signOut({
              fetchOptions: {
                onSuccess: () => window.location.assign("/login?redirect=%2Fseeds"),
              },
            })
          }
        >
          Sign out and sign in again
        </Button>
        <Button onClick={() => window.location.reload()}>Retry</Button>
        {errorMessage !== "Connect your openJII account to use Seeds" && (
          <Button variant="outline" asChild>
            <Link to="/account">Your account</Link>
          </Button>
        )}
      </div>
    </main>
  );
}

function SeedsLayout() {
  const { seedQueryScope } = Route.useRouteContext();
  return (
    <SeedLabelQueueProvider key={JSON.stringify(seedQueryScope)}>
      <SeedLabelNavigation />
      <Outlet />
    </SeedLabelQueueProvider>
  );
}
