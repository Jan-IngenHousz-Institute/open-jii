import { orpc } from "@/lib/orpc";
import { createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import type { FetchQueryOptions } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { auth } from "~/app/actions/auth";

import { contract } from "@repo/api/contract";

import DevicesPage, { generateMetadata as devicesMetadata } from "./devices/page";
import * as archive from "./experiments-archive/page";
import * as experiments from "./experiments/page";
import * as macros from "./macros/page";
import OrganizationsPage from "./organizations/page";
import * as protocols from "./protocols/page";
import * as workbooks from "./workbooks/page";

vi.mock("@/components/metrics/resource-metrics-summary", () => ({
  ResourceMetricsSummary: ({ kind }: { kind: string }) => <div data-testid="metrics">{kind}</div>,
}));
vi.mock("@/components/iot-devices/iot-devices-table-view", () => ({
  IotDevicesTableView: () => <div data-testid="devices" />,
}));
vi.mock("./organizations/organizations-list-content", () => ({
  default: () => <div data-testid="organizations" />,
}));
vi.mock("@/components/list-experiments", () => ({
  ListExperiments: ({ archived = false }) => (
    <div data-testid={archived ? "experiments-archive" : "experiments"} />
  ),
}));
vi.mock("@/components/list-macros", () => ({
  ListMacros: () => <div data-testid="macros" />,
}));
vi.mock("@/components/list-protocols", () => ({
  ListProtocols: () => <div data-testid="protocols" />,
}));
vi.mock("@/components/list-workbooks", () => ({
  ListWorkbooks: () => <div data-testid="workbooks" />,
}));

const params = Promise.resolve({ locale: "en-US" });
let keys: FetchQueryOptions["queryKey"][] | undefined;
beforeEach(() => {
  keys = undefined;
});

vi.mock("@/components/server-prefetch/prefetched-queries", () => ({
  PrefetchedQueries: ({
    queries,
    children,
  }: {
    queries: (utils: typeof orpc) => FetchQueryOptions[];
    children: ReactNode;
  }) => {
    keys = queries(orpc).map((query) => query.queryKey);
    return children;
  },
}));

describe.each([
  {
    section: "experiments",
    route: experiments,
    filter: { status: "active" },
    key: orpc.experiments.listExperiments.queryKey({ input: { page: 1 } }),
  },
  {
    section: "experiments-archive",
    route: archive,
    key: orpc.experiments.listExperiments.queryKey({
      input: { page: 1, status: ["archived"], scope: "related" },
    }),
  },
  {
    section: "macros",
    route: macros,
    filter: { language: "r" },
    key: orpc.macros.listMacros.queryKey({ input: { page: 1, fields: "summary" } }),
  },
  {
    section: "protocols",
    route: protocols,
    filter: { family: "multispeq" },
    key: orpc.protocols.listProtocols.queryKey({ input: { page: 1 } }),
  },
  {
    section: "workbooks",
    route: workbooks,
    key: orpc.workbooks.listWorkbooks.queryKey({ input: { page: 1 } }),
  },
])("$section page", ({ section, route, filter, key }) => {
  const renderPage = async (view: Record<string, string | undefined> = {}) =>
    render(await route.default({ params, searchParams: Promise.resolve(view) }));

  it("uses the page title, renders its list and prefetches the correct first page", async () => {
    const title =
      section === "experiments-archive" ? "experiments.archiveTitle" : `${section}.title`;
    expect(await route.generateMetadata({ params })).toEqual({ title });
    await renderPage();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    expect(screen.getByTestId(section)).toBeInTheDocument();
    if (section === "experiments-archive") expect(screen.queryByTestId("metrics")).toBeNull();
    else expect(screen.getByTestId("metrics")).toHaveTextContent(section.slice(0, -1));
    expect(keys).toEqual([key]);
  });

  if (filter) {
    it("skips the default query with its own filter", async () => {
      await renderPage(filter);
      expect(keys).toEqual([]);
    });
  }
});

describe("shared list prefetch", () => {
  const renderPage = async (view: Record<string, string | undefined>) =>
    render(
      await experiments.default({
        params,
        searchParams: Promise.resolve(view),
      }),
    );

  it.each([{ q: "" }, { page: "1" }])("treats %o as the default view", async (view) => {
    await renderPage(view);
    expect(keys).toEqual([orpc.experiments.listExperiments.queryKey({ input: { page: 1 } })]);
  });

  it.each([
    { sort: '[{"field":"name","direction":"asc"}]' },
    { sort: "[]" },
    { visibility: "private" },
    { q: "wheat" },
    { q: " " },
    { page: "2" },
  ])("lets the browser fetch %o from URL state", async (view) => {
    await renderPage(view);
    expect(keys).toEqual([]);
  });
});

it("prefetches exactly the unpaged fleet and groups on the devices page", async () => {
  expect(await devicesMetadata({ params })).toEqual({ title: "iot.devices.title" });
  server.mount(contract.iot.listIotDevices, { body: [] });
  server.mount(contract.iot.listIotDeviceGroups, { body: [] });
  render(<DevicesPage />);
  expect(screen.getByTestId("devices")).toBeInTheDocument();
  expect(keys).toEqual([
    orpc.iot.listIotDevices.queryKey({ input: {} }),
    orpc.iot.listIotDeviceGroups.queryKey(),
  ]);
});

describe("organization directory", () => {
  async function renderDirectory(view: { q?: string; sort?: string; type?: string } = {}) {
    vi.mocked(auth).mockResolvedValue(createSession({ user: { id: "user-ana" } }));
    render(await OrganizationsPage({ params, searchParams: Promise.resolve(view) }));
  }

  it("uses the current account's key and leaves the title to the shell", async () => {
    await renderDirectory();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByText("organizations.listDescription")).not.toBeInTheDocument();
    expect(screen.getByTestId("organizations")).toBeInTheDocument();
    expect(keys).toEqual([
      [
        ...orpc.organizations.listOrganizations.queryKey({ input: { scope: "all" } }),
        { principal: "user-ana" },
      ],
    ]);
  });

  it.each([{ q: "lab" }, { sort: '[{"field":"name","direction":"asc"}]' }, { type: "university" }])(
    "leaves %o to the browser",
    async (view) => {
      await renderDirectory(view);
      expect(keys).toEqual([]);
    },
  );
});
