import { createFileRoute, useRouter } from "@tanstack/react-router";

import { SeedObservationTypes } from "../../components/seeds/observation-types.tsx";
import { getSeedObservationSettings } from "../../modules/seeds/presentation/seeds-observations.functions.ts";
export const Route = createFileRoute("/_protected/seeds/settings/observation-types")({
  loader: () => getSeedObservationSettings(),
  component: ObservationTypesPage,
});
function ObservationTypesPage() {
  const { canEditTypes } = Route.useLoaderData();
  const { seedQueryScope } = Route.useRouteContext();
  const router = useRouter();
  return (
    <div className="ph-no-capture contents">
      <SeedObservationTypes
        queryScope={seedQueryScope}
        canEditTypes={canEditTypes}
        onChanged={async () => {
          await router.invalidate();
        }}
      />
    </div>
  );
}
