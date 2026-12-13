import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  loaders: new Map<
    string,
    (args: {
      context: {
        seedQueryScope: readonly string[];
        queryClient: { fetchQuery: (query: unknown) => Promise<unknown> };
      };
      params: { trialId: string };
    }) => unknown
  >(),
  trials: vi.fn((scope: readonly string[]) => ({
    queryKey: [...scope, "trials"],
  })),
  trial: vi.fn((scope: readonly string[], id: string) => ({
    queryKey: [...scope, "trials", id],
  })),
  packets: vi.fn((scope: readonly string[]) => ({
    queryKey: [...scope, "sowing-packets"],
  })),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute:
    (path: string) => (options: { loader: NonNullable<ReturnType<typeof state.loaders.get>> }) => {
      state.loaders.set(path, options.loader);
      return options;
    },
  Link: () => null,
  useRouter: vi.fn(),
  useNavigate: vi.fn(),
}));
vi.mock("../../../../modules/seeds/presentation/seeds-trials-query.ts", () => ({
  seedTrialsQuery: state.trials,
  seedTrialQuery: state.trial,
  seedSowingPacketsQuery: state.packets,
}));
vi.mock("../../../../components/data-table.tsx", () => ({ DataTable: () => null }));
vi.mock("../../../../components/seeds/trial-detail.tsx", () => ({
  SeedTrialPage: () => null,
}));
vi.mock("../../../../components/seeds/trial-form.tsx", () => ({
  SeedTrialForm: () => null,
}));

import "./index.tsx";
import "./$trialId.tsx";

it("loads both trial routes using only the parent's opaque cache scope", async () => {
  const scope = ["seeds", "opaque-per-user-collection-cache-key"];
  const fetchQuery = vi.fn(async (_query: unknown) => null);
  // No session, collection row or tenant identifier is available to these children.
  const args = {
    context: { seedQueryScope: scope, queryClient: { fetchQuery } },
    params: { trialId: "trial-reference" },
  };
  const list = state.loaders.get("/_protected/seeds/trials/");
  const detail = state.loaders.get("/_protected/seeds/trials/$trialId");
  if (!list || !detail) throw new Error("Trial route loaders were not registered");
  await list(args);
  await detail(args);
  expect(state.trials).toHaveBeenCalledWith(scope);
  expect(state.trial).toHaveBeenCalledWith(scope, args.params.trialId);
  expect(state.packets).toHaveBeenCalledWith(scope);
  expect(fetchQuery).toHaveBeenCalledTimes(3);
});
