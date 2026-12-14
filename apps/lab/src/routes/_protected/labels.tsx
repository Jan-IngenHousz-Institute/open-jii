import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import { QrCode } from "@repo/ui/components/qr-code";

import { labelOrigin } from "../../modules/equipment/presentation/csv.functions.ts";
import { registerQuery } from "../../modules/equipment/presentation/register-query.ts";
export const Route = createFileRoute("/_protected/labels")({
  validateSearch: z.object({ tags: z.array(z.string()).catch([]) }),
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(registerQuery);
    return { origin: await labelOrigin() };
  },
  component: Labels,
});
function Labels() {
  const search = Route.useSearch();
  const { origin } = Route.useLoaderData();
  const { data } = useSuspenseQuery(registerQuery);
  const units = data.assets.filter((unit) => search.tags.includes(unit.assetTag));
  return (
    <main>
      <div data-app-chrome className="flex items-center justify-between gap-3">
        <h1>QR labels</h1>
        <Button onClick={() => window.print()}>Print labels</Button>
      </div>
      {units.length === 0 && <p>Select instruments in the asset list to print labels.</p>}
      <div className="label-sheet grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {units.map((unit) => (
          <div
            key={unit.id}
            // oxlint-disable-next-line theme/tokens -- QR labels must print black on white regardless of theme.
            className="instrument-label flex items-center gap-3 rounded-md border bg-white p-3 text-black"
          >
            <QrCode
              value={new URL(`/assets/${encodeURIComponent(unit.assetTag)}`, origin).toString()}
              size={88}
              level="L"
              color="#000000"
              title={unit.assetTag}
            />
            <div className="min-w-0">
              <p className="text-lg font-semibold">{unit.assetTag}</p>
              <p className="text-xs">{unit.typeName}</p>
              <p className="font-mono text-[9px] break-all">{unit.serialNumber}</p>
              <p className="mt-2 text-[9px]">Jan Ingenhousz Institute</p>
            </div>
          </div>
        ))}
      </div>
    </main>
  );
}
