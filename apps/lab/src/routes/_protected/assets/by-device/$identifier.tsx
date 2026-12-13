import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";

import { assetFilters } from "../../../../modules/equipment/core/models/workflow.ts";
import { getDeviceAsset } from "../../../../modules/equipment/presentation/device-asset.functions.ts";

export const Route = createFileRoute("/_protected/assets/by-device/$identifier")({
  loader: async ({ params }) => {
    const tag = await getDeviceAsset({
      data: { identifier: params.identifier },
    });
    if (!tag) throw notFound();
    throw redirect({ to: "/assets/$tag", params: { tag }, replace: true });
  },
  notFoundComponent: () => (
    <main className="space-y-4">
      <h1>Device not found in Equipment</h1>
      <p>
        No unique registered asset matches this device identifier. Ask an Equipment administrator to
        check its registration.
      </p>
      <Link to="/assets" search={assetFilters.parse({})} className="underline">
        Browse equipment
      </Link>
    </main>
  ),
});
