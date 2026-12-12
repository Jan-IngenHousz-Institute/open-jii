import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import React from "react";
import { ActivityIndicator, FlatList } from "react-native";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { orpc } from "~/shared/api/orpc";
import { initI18n } from "~/shared/i18n";
import common from "~/shared/i18n/locales/en-US/common.json";
import discover from "~/shared/i18n/locales/en-US/discover.json";
import organizations from "~/shared/i18n/locales/en-US/organizations.json";
import { deferred } from "~/shared/testing/deferred";
import { shouldPersistQuery } from "~/shared/ui/persist-query-filter";
import { queryDefaultOptions } from "~/shared/ui/query-defaults";

import { DiscoverScreen } from "./discover-screen";

const { listExperiments, listOrganizations, params, push, setOptions, openSheet } = vi.hoisted(
  () => ({
    listExperiments: vi.fn(),
    listOrganizations: vi.fn(),
    params: { tab: undefined as string | string[] | undefined },
    push: vi.fn(),
    setOptions: vi.fn(),
    openSheet: vi.fn(),
  }),
);

const account = vi.hoisted(() => ({ id: "reader-a" }));
vi.mock("~/features/auth/hooks/use-session", () => ({ useSession: () => ({ user: account }) }));
vi.mock("~/shared/api/orpc", async () => {
  const { createTanstackQueryUtils } = await import("@orpc/tanstack-query");
  return {
    orpc: createTanstackQueryUtils({
      experiments: { listExperiments: vi.fn<() => Promise<unknown>>() },
      organizations: { listOrganizations: vi.fn<() => Promise<unknown>>() },
      search: {
        globalSearch: async ({ view, ...input }: { view: string; query?: string }) => {
          const load = view === "experiment" ? listExperiments : listOrganizations;
          return { view, data: (await load(input)) as unknown };
        },
      },
    }),
  };
});
vi.mock("expo-router", () => ({
  router: { push },
  useLocalSearchParams: () => params,
  useNavigation: () => ({ setOptions }),
}));
vi.mock("~/features/experiments/hooks/use-join-code-entry-sheet", () => ({
  useJoinCodeEntrySheet: () => ({ open: openSheet, sheet: null }),
}));

const experiment = { id: "exp-1", name: "Canopy Phi2 Sweep", membershipStatus: "member" };
const lab = { id: "org-1", name: "Zebra Lab", membershipStatus: "none", memberCount: 6 };
const firstPage = { items: [experiment], page: 1, pageSize: 20, totalPages: 2, totalCount: 37 };
let client: QueryClient;

function renderDiscover(tab?: string | string[]) {
  params.tab = tab;
  return render(
    <QueryClientProvider client={client}>
      <DiscoverScreen />
    </QueryClientProvider>,
  );
}

function typeSearch(value: string) {
  fireEvent.changeText(screen.getByPlaceholderText(discover.search.placeholder), value);
}

function list() {
  return screen.UNSAFE_getByType(FlatList).props;
}

beforeAll(async () => {
  await initI18n();
});

beforeEach(() => {
  vi.clearAllMocks();
  account.id = "reader-a";
  client = new QueryClient({
    defaultOptions: { queries: { ...queryDefaultOptions.queries, retryDelay: 0 } },
  });
  listExperiments.mockResolvedValue(firstPage);
  listOrganizations.mockResolvedValue({ organizations: [lab] });
});

afterEach(() => {
  cleanup();
  client.clear();
  onlineManager.setOnline(true);
  vi.useRealTimers();
});

describe("DiscoverScreen", () => {
  it("opens on experiments with one search field, two accessible tabs and a join code", async () => {
    renderDiscover();

    expect(setOptions).toHaveBeenCalledWith({ title: discover.title });
    expect(screen.getAllByPlaceholderText(discover.search.placeholder)).toHaveLength(1);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.props.accessibilityState.selected)).toEqual([true, false]);
    expect(screen.queryByLabelText(discover.search.clear)).toBeNull();
    expect(screen.getByText(discover.loading)).toBeTruthy();
    expect(screen.getByText("0")).toBeTruthy();
    expect(screen.getByText(discover.haveCodeHint)).toBeTruthy();
    fireEvent.press(screen.getByText(discover.haveCode));
    expect(openSheet).toHaveBeenCalledOnce();
    expect(push).not.toHaveBeenCalled();

    fireEvent.press(await screen.findByText(experiment.name));
    expect(push).toHaveBeenCalledWith({
      pathname: "/discover/[id]",
      params: { id: experiment.id },
    });
    expect(listExperiments.mock.calls[0]?.[0]).toEqual({
      scope: "all",
      query: undefined,
      page: 1,
      pageSize: 20,
    });
    expect(listOrganizations).not.toHaveBeenCalled();
  });

  it.each([{ tab: "protocols" }, { tab: ["unknown", "organizations"] }])(
    "falls back to experiments for an unknown first tab ($tab)",
    async ({ tab }) => {
      renderDiscover(tab);
      expect(await screen.findByText(experiment.name)).toBeTruthy();
      expect(listOrganizations).not.toHaveBeenCalled();
    },
  );

  it("takes the first tab param and keeps the unpaged organization order and detail route", async () => {
    const second = { ...lab, id: "org-2", name: "Alpha Lab" };
    listOrganizations.mockResolvedValue({ organizations: [lab, second] });
    renderDiscover(["organizations", "experiments"]);

    expect(screen.getByText(organizations.loading)).toBeTruthy();
    expect(await screen.findByText("2")).toBeTruthy();
    expect(list().data).toEqual([lab, second]);
    expect(list().onEndReached).toBeUndefined();
    expect(screen.queryByText(discover.haveCode)).toBeNull();
    fireEvent.press(screen.getByText(second.name));
    expect(push).toHaveBeenCalledWith({
      pathname: "/organizations/[id]",
      params: { id: second.id },
    });
    expect(listOrganizations.mock.calls[0]?.[0]).toEqual({ scope: "all", query: undefined });
    expect(listExperiments).not.toHaveBeenCalled();
  });

  it("debounces one trimmed term, switches the active query and clears back to browse", async () => {
    vi.useFakeTimers();
    const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    renderDiscover();
    await advance(1);

    typeSearch("   ");
    await advance(250);
    expect(screen.queryByLabelText(discover.search.clear)).toBeNull();
    typeSearch("can");
    await advance(100);
    typeSearch("  canopy  ");
    await advance(249);
    expect(listExperiments).toHaveBeenCalledOnce();
    expect(listOrganizations).not.toHaveBeenCalled();

    await advance(1);
    expect(listExperiments.mock.calls[1]?.[0]).toEqual({
      scope: "all",
      query: "canopy",
      page: 1,
      pageSize: 20,
    });
    await advance(1);
    expect(screen.getByText("37")).toBeTruthy();

    fireEvent.press(screen.getByText(discover.tabs.organizations));
    expect(screen.queryByText("37")).toBeNull();
    expect(screen.queryByText(experiment.name)).toBeNull();
    expect(screen.getByDisplayValue("  canopy  ")).toBeTruthy();
    expect(listOrganizations.mock.calls[0]?.[0]).toEqual({ scope: "all", query: "canopy" });
    await advance(1);
    expect(screen.getByText("1")).toBeTruthy();

    fireEvent.press(screen.getByLabelText(discover.search.clear));
    await advance(250);
    expect(listOrganizations.mock.calls[1]?.[0]).toEqual({ scope: "all", query: undefined });
    expect(listExperiments).toHaveBeenCalledTimes(2);
  });

  it("loads the next experiment page once and updates the total from the last envelope", async () => {
    const next = deferred<unknown>();
    listExperiments.mockResolvedValueOnce(firstPage).mockReturnValueOnce(next.promise);
    renderDiscover();

    expect(await screen.findByText("37")).toBeTruthy();
    const { onEndReached } = list();
    act(() => {
      onEndReached();
      onEndReached();
    });
    await waitFor(() => expect(screen.UNSAFE_getByType(ActivityIndicator)).toBeTruthy());
    expect(listExperiments.mock.calls[1]?.[0]).toMatchObject({ page: 2, pageSize: 20 });
    expect(list().refreshControl.props.refreshing).toBe(false);
    expect(listExperiments).toHaveBeenCalledTimes(2);

    const second = { ...experiment, id: "exp-2", name: "Field study" };
    next.resolve({ ...firstPage, items: [second], page: 2, totalCount: 36 });
    expect(await screen.findByText("36")).toBeTruthy();
    expect(list().data).toEqual([experiment, second]);
    act(() => list().onEndReached?.());
    expect(listExperiments).toHaveBeenCalledTimes(2);
  });

  it("falls back to the row count for a bare experiment array", async () => {
    listExperiments.mockResolvedValue([experiment]);
    renderDiscover();
    expect(await screen.findByText("1")).toBeTruthy();
    act(() => list().onEndReached?.());
    expect(listExperiments).toHaveBeenCalledOnce();
  });

  describe.each([
    {
      tab: "experiments",
      labels: discover,
      procedure: listExperiments,
      row: experiment,
      empty: { ...firstPage, items: [], totalCount: 0, totalPages: 0 },
      key: orpc.experiments.listExperiments.key(),
    },
    {
      tab: "organizations",
      labels: organizations,
      procedure: listOrganizations,
      row: lab,
      empty: { organizations: [] },
      key: orpc.organizations.listOrganizations.key(),
    },
  ])("$tab", ({ tab, labels, procedure, row, empty, key }) => {
    it("hides private rows immediately when the account changes without a manual logout", async () => {
      const view = renderDiscover(tab);
      expect(await screen.findByText(row.name)).toBeTruthy();
      const pending = deferred<void>();
      procedure.mockImplementation(async () => {
        await pending.promise;
        throw new Error("network");
      });
      account.id = "reader-b";
      view.rerender(
        <QueryClientProvider client={client}>
          <DiscoverScreen />
        </QueryClientProvider>,
      );
      expect(screen.queryByText(row.name)).toBeNull();
      expect(screen.getByText(labels.loading)).toBeTruthy();
      pending.resolve();
      expect(await screen.findByText(labels.loadFailed)).toBeTruthy();
      expect(screen.queryByText(row.name)).toBeNull();
    });

    it("keeps prior rows while searching and distinguishes an empty directory from no matches", async () => {
      renderDiscover(tab);
      expect(await screen.findByText(row.name)).toBeTruthy();

      const pending = deferred<unknown>();
      procedure.mockReturnValueOnce(pending.promise);
      typeSearch("missing");
      await waitFor(() => expect(procedure).toHaveBeenCalledTimes(2));
      expect(screen.getByText(row.name)).toBeTruthy();
      expect(screen.UNSAFE_getByType(ActivityIndicator)).toBeTruthy();
      pending.resolve(empty);
      expect(await screen.findByText(labels.search.noResults)).toBeTruthy();

      procedure.mockResolvedValue(empty);
      typeSearch("   ");
      expect(await screen.findByText(labels.empty)).toBeTruthy();
      expect(client.getQueryCache().findAll({ queryKey: key })).toHaveLength(2);
    });

    it("keeps list invalidation, foreground refresh and transient search caching", async () => {
      renderDiscover(tab);
      typeSearch("canopy");
      await waitFor(() => expect(procedure).toHaveBeenCalledTimes(2));
      await act(async () => {
        await client.invalidateQueries({ queryKey: key });
      });
      expect(procedure).toHaveBeenCalledTimes(3);
      const queries = client.getQueryCache().findAll({ queryKey: key });
      expect(queries).toHaveLength(2);
      for (const query of queries) {
        expect(shouldPersistQuery(query)).toBe(false);
        expect(query.options).toMatchObject({
          meta: { suppressToast: true },
          networkMode: "offlineFirst",
          refetchOnMount: true,
          refetchOnWindowFocus: true,
          gcTime: tab === "experiments" ? 5 * 60 * 1000 : Infinity,
        });
      }
    });

    it("keeps cached rows and the browse count through a failed pull-to-refresh", async () => {
      const count = tab === "experiments" ? "37" : "1";
      renderDiscover(tab);
      expect(await screen.findByText(count)).toBeTruthy();
      const refresh = deferred<void>();
      procedure.mockImplementation(async () => {
        await refresh.promise;
        throw new Error("network");
      });
      act(() => list().refreshControl.props.onRefresh());
      await waitFor(() => expect(list().refreshControl.props.refreshing).toBe(true));
      expect(screen.getByText(count)).toBeTruthy();
      refresh.resolve();
      await waitFor(() => expect(list().refreshControl.props.refreshing).toBe(false));
      expect(screen.getByText(row.name)).toBeTruthy();
      expect(screen.getByText(count)).toBeTruthy();
      expect(screen.queryByText(labels.loadFailed)).toBeNull();
    });

    it("distinguishes a paused cold load from an empty result or failure", async () => {
      onlineManager.setOnline(false);
      procedure.mockRejectedValue(new Error("network"));
      renderDiscover(tab);
      expect(await screen.findByText(labels.offline)).toBeTruthy();
      expect(screen.getByText(common.retry)).toBeTruthy();
      expect(screen.queryByText(labels.loadFailed)).toBeNull();
      expect(screen.queryByText(labels.empty)).toBeNull();
      if (tab === "experiments") expect(screen.getByText(discover.haveCode)).toBeTruthy();
    });

    it("retries inline after a failure, including when cached rows are empty", async () => {
      procedure.mockRejectedValue(new Error("failed"));
      renderDiscover(tab);
      expect(await screen.findByText(labels.loadFailed)).toBeTruthy();
      procedure.mockResolvedValue(empty);
      fireEvent.press(screen.getByText(common.retry));
      expect(await screen.findByText(labels.empty)).toBeTruthy();
      procedure.mockRejectedValue(new Error("failed"));
      act(() => list().refreshControl.props.onRefresh());
      expect(await screen.findByText(labels.loadFailed)).toBeTruthy();
    });
  });
});
