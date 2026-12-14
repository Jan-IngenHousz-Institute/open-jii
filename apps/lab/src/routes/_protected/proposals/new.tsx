import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { z } from "zod";

import { ProposalWizard } from "../../../components/proposal-wizard.tsx";
import { proposalInstrument } from "../../../modules/equipment/core/models/proposal.ts";
import {
  proposalCatalogueQueryFor,
  proposalQuery,
} from "../../../modules/equipment/presentation/proposals-query.ts";
export const Route = createFileRoute("/_protected/proposals/new")({
  validateSearch: z.object({
    instrument: proposalInstrument.optional().catch(undefined),
    draft: z.uuid().optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => ({ draft: search.draft }),
  loader: ({ context, deps }) =>
    Promise.all([
      context.queryClient.fetchQuery(proposalCatalogueQueryFor(!context.equipmentEnabled)),
      ...(deps.draft
        ? [
            context.queryClient.fetchQuery(
              proposalQuery(deps.draft, context.session.user.id, !context.equipmentEnabled),
            ),
          ]
        : []),
    ]),
  component: NewProposal,
});
function NewProposal() {
  const { draft, instrument } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { session } = Route.useRouteContext();
  const [newId] = useState(() => crypto.randomUUID());
  const onSaved = useCallback(
    async (id: string) => {
      if (!draft)
        await navigate({
          search: (previous) => ({ ...previous, draft: id }),
          replace: true,
        });
    },
    [draft, navigate],
  );
  const { data: catalogue } = useSuspenseQuery(
    proposalCatalogueQueryFor(session.user.accessStatus !== "approved"),
  );
  if (!catalogue.parameters)
    return (
      <main className="ph-no-capture space-y-4">
        <h1>Propose a deployment</h1>
        <section className="space-y-3 rounded-md border p-4" aria-label="Kit setup required">
          <h2>Kit parameters haven't been set up</h2>
          <p>
            The equipment team needs to configure kit parameters before you can propose a
            deployment. Please contact them to continue.
          </p>
          {session.user.accessStatus === "approved" &&
            session.user.role?.split(",").includes("admin") && (
              <div className="space-y-3">
                <p>
                  Run the reference bootstrap (<code>pnpm run db:bootstrap</code>) to create missing
                  kit parameter rows, then review the parameters in Kit rules.
                </p>
                <Link to="/admin/kit-rules" className="inline-block underline">
                  Set up kit parameters in Kit rules
                </Link>
              </div>
            )}
        </section>
      </main>
    );
  return (
    <WizardLoader
      key={draft ?? newId}
      id={draft ?? newId}
      draft={draft}
      userId={session.user.id}
      open={session.user.accessStatus !== "approved"}
      catalogue={{ ...catalogue, parameters: catalogue.parameters }}
      instrument={instrument}
      onSaved={onSaved}
    />
  );
}
function WizardLoader({
  id,
  draft,
  userId,
  open,
  catalogue,
  instrument,
  onSaved,
}: {
  id: string;
  draft?: string;
  userId: string;
  open: boolean;
  catalogue: React.ComponentProps<typeof ProposalWizard>["catalogue"];
  instrument?: React.ComponentProps<typeof ProposalWizard>["instrument"];
  onSaved: (id: string) => Promise<void>;
}) {
  const { data } = useQuery({
    ...proposalQuery(id, userId, open),
    enabled: !!draft,
  });
  if (draft && !data)
    return (
      <main className="ph-no-capture">
        <h1>Loading proposal…</h1>
      </main>
    );
  return (
    <ProposalWizard
      id={id}
      initial={draft ? data : undefined}
      catalogue={catalogue}
      instrument={instrument}
      onSaved={onSaved}
    />
  );
}
