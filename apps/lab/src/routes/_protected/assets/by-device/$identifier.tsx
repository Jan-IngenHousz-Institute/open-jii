import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";

import { PageState } from "../../../../components/page-state.tsx";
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
    <PageState
      title="Device not found in Equipment"
      description="No unique registered asset matches this device identifier. Ask an Equipment administrator to check its registration."
    >
      <Link to="/assets" search={assetFilters.parse({})} className="underline">
        Browse equipment
      </Link>
    </PageState>
  ),
});
