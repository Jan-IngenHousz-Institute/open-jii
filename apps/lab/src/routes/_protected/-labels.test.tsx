import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { PrintedSeedLabel } from "../../components/seeds/printed-label.tsx";
import { Route } from "./labels.tsx";

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => ({ tags: ["AMB-0001"] }),
    useLoaderData: () => ({ origin: "https://equipment.example.test" }),
  }),
}));
vi.mock("@tanstack/react-query", () => ({
  useSuspenseQuery: () => ({ data: { assets: [{ id: "1", assetTag: "AMB-0001" }] } }),
}));
vi.mock("../../modules/equipment/presentation/register-query.ts", () => ({ registerQuery: {} }));
vi.mock("../../modules/equipment/presentation/csv.functions.ts", () => ({}));

// At 43 to 53 bytes only level L fits 29 modules plus the two four-module margins.
it("prints the equipment URL at level L", () => {
  const Labels = Route.options.component;
  if (!Labels) throw new Error("Missing labels route component");
  expect(renderToStaticMarkup(<Labels />)).toContain('viewBox="0 0 37 37"');
});

it("prints the seed URL at level L", () => {
  const html = renderToStaticMarkup(
    <PrintedSeedLabel
      label={{
        packetId: "1",
        packetCode: "P1",
        labelCode: "S01234567",
        scanText: "https://equipment.example.invalid/l/S01234567",
        lot: { id: "2", code: "L1" },
        genotype: null,
        originPlot: null,
      }}
    />,
  );
  expect(html).toContain('viewBox="0 0 37 37"');
});
