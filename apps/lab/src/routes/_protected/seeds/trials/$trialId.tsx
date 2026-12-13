import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useRouter } from "@tanstack/react-router";

import { SeedTrialPage } from "../../../../components/seeds/trial-detail.tsx";
import {
  seedSowingPacketsQuery,
  seedTrialQuery,
} from "../../../../modules/seeds/presentation/seeds-trials-query.ts";
export const Route = createFileRoute("/_protected/seeds/trials/$trialId")({
  loader: ({ context, params }) => {
    return Promise.all([
      context.queryClient.fetchQuery(seedTrialQuery(context.seedQueryScope, params.trialId)),
      context.queryClient.fetchQuery(seedSowingPacketsQuery(context.seedQueryScope)),
    ]);
  },
  component: Trial,
});
function Trial() {
  const { trialId } = Route.useParams();
  const { seedQueryScope } = Route.useRouteContext();
  const client = useQueryClient();
  const router = useRouter();
  return (
    <SeedTrialPage
      trialId={trialId}
      queryScope={seedQueryScope}
      onChanged={async () => {
        await client.invalidateQueries({ queryKey: seedQueryScope });
        await router.invalidate({ sync: true });
      }}
    />
  );
}
