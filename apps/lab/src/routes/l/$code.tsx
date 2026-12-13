import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";

import { PublicLayout } from "../../components/public-layout.tsx";
import { Button } from "../../components/ui/button.tsx";
import { seedLabelCode } from "../../modules/seeds/core/models/label.ts";
import { resolveSeedLabel } from "../../modules/seeds/presentation/seeds-labels.functions.ts";
export const Route = createFileRoute("/l/$code")({
  beforeLoad: async ({ params }) => {
    const code = seedLabelCode.safeParse(params.code);
    if (!code.success) throw notFound();
    const returnTo = `/l/${code.data}`;
    let packet: Awaited<ReturnType<typeof resolveSeedLabel>>;
    try {
      packet = await resolveSeedLabel({ data: { code: code.data } });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message === "Unauthorized")
        throw redirect({
          to: "/login",
          search: { redirect: returnTo, error: "" },
        });
      if (message === "Accept the current terms before using the register")
        throw redirect({ to: "/terms", search: { redirect: returnTo } });
      throw new Error("Label unavailable");
    }
    throw redirect({
      to: "/seeds/lots/$code",
      params: { code: packet.lotCode },
      hash: `seed-packet-${packet.packetId}`,
    });
  },
  errorComponent: LabelUnavailable,
  notFoundComponent: LabelUnavailable,
});
function LabelUnavailable() {
  return (
    <PublicLayout>
      <main className="mx-auto max-w-xl space-y-4 px-4 py-12">
        <h1>Label unavailable</h1>
        <p>
          Check the label and your collection access, then try again. Packet details are available
          only to authorized members.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => window.location.reload()}>Retry</Button>
          <Button variant="outline" asChild>
            <Link to="/seeds">Seed collection</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/account">Your account</Link>
          </Button>
        </div>
      </main>
    </PublicLayout>
  );
}
