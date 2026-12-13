import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { seedLotTrialsQuery } from "../../modules/seeds/presentation/seeds-trials-query.ts";
import type { SeedTrialQueryScope } from "../../modules/seeds/presentation/seeds-trials-query.ts";
export function SeedLotTrials({
  lotId,
  queryScope,
}: {
  lotId: string;
  queryScope: SeedTrialQueryScope;
  onChanged: () => Promise<void>;
}) {
  const query = useQuery(seedLotTrialsQuery(queryScope, lotId));
  return (
    <section aria-label="Trials sown into" className="space-y-3">
      <h2>Trials sown into</h2>
      {query.isPending ? (
        <p>Loading trials…</p>
      ) : query.isError ? (
        <p role="alert">Trials could not be loaded.</p>
      ) : query.data.length ? (
        <ul className="space-y-3">
          {query.data.map((row) => (
            <li key={row.sowingId} className="rounded-md border p-3 text-sm">
              <Link
                to="/seeds/trials/$trialId"
                params={{ trialId: row.trialId }}
                className="font-medium underline"
              >
                {row.code} · {row.name}
              </Link>
              <p>
                {row.season} · Plot{" "}
                <span className="font-mono whitespace-pre-wrap">{row.plot}</span> · Replicate{" "}
                <span className="font-mono whitespace-pre-wrap">{row.replicate || "—"}</span> ·{" "}
                {row.sownOn} (UTC){row.cancelled ? " · Sowing cancelled" : ""}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">This lot has no confirmed sowings.</p>
      )}
    </section>
  );
}
