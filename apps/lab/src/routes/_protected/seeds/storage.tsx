import { createFileRoute, useRouter } from "@tanstack/react-router";

import { SeedStorageManager } from "../../../components/seeds/storage-panel.tsx";
import { getSeedStorage } from "../../../modules/seeds/presentation/seeds-storage.functions.ts";
export const Route = createFileRoute("/_protected/seeds/storage")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData({
      queryKey: [...context.seedQueryScope, "storage-places"],
      queryFn: () => getSeedStorage(),
    }),
  component: StoragePage,
});
function StoragePage() {
  const { seedQueryScope } = Route.useRouteContext();
  const router = useRouter();
  return (
    <main className="space-y-6">
      <div>
        <h1>Seed storage</h1>
        <p className="mt-2 text-muted-foreground">
          Find stored packets and set up rooms, cabinets and boxes for this seed collection.
        </p>
      </div>
      <SeedStorageManager
        queryScope={seedQueryScope}
        onChanged={async () => {
          await router.invalidate();
        }}
      />
    </main>
  );
}
