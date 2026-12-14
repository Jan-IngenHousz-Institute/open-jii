import { createFileRoute, Link, Outlet } from "@tanstack/react-router";

import { Button } from "@repo/ui/components/button";

import { PageState } from "../../components/page-state.tsx";
import {
  SeedLabelNavigation,
  SeedLabelQueueProvider,
} from "../../components/seeds/label-queue.tsx";
import { seedAccessMessages } from "../../lib/page-errors.ts";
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
    <PageState
      title="Seed record was not found"
      description="Check the code or return to the collection."
    >
      <Link to="/seeds" className="text-primary underline">
        Seed collection
      </Link>
    </PageState>
  ),
  component: SeedsLayout,
});
function SeedPageError({ error }: { error: unknown }) {
  const errorMessage = error instanceof Error ? error.message : "";
  const message = seedAccessMessages.includes(errorMessage)
    ? errorMessage
    : "Check your access or try again. Seed details are shown only to authorized collection members.";
  return (
    <PageState title="Seeds are unavailable" description={message}>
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
    </PageState>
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
