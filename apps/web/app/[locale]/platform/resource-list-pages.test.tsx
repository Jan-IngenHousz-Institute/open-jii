import { orpc } from "@/lib/orpc";
import { render, screen } from "@/test/test-utils";
import type { FetchQueryOptions } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";

import * as archive from "./experiments-archive/page";
import * as experiments from "./experiments/page";
import * as macros from "./macros/page";
import * as protocols from "./protocols/page";
import * as workbooks from "./workbooks/page";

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

let prefetched: FetchQueryOptions[];
vi.mock("@/components/server-prefetch/prefetched-queries", () => ({
  PrefetchedQueries: ({
    queries,
    children,
  }: {
    queries: (utils: typeof orpc) => FetchQueryOptions[];
    children: ReactNode;
  }) => {
    prefetched = queries(orpc);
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
  const params = Promise.resolve({ locale: "en-US" });
  const renderPage = async (view: Record<string, string | undefined> = {}) =>
    render(await route.default({ params, searchParams: Promise.resolve(view) }));

  it("uses the page title in metadata, leaves the heading to the shell and renders the list", async () => {
    const title =
      section === "experiments-archive" ? "experiments.archiveTitle" : `${section}.title`;
    expect(await route.generateMetadata({ params })).toEqual({ title });

    await renderPage();

    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByText(title)).not.toBeInTheDocument();
    expect(screen.getByTestId(section)).toBeInTheDocument();
  });

  it.each([{}, { q: "" }, { page: "1" }])(
    "prefetches exactly the default page for %o",
    async (view) => {
      await renderPage(view);
      expect(prefetched.map((query) => query.queryKey)).toEqual([key]);
    },
  );

  it.each([
    { sort: '[{"field":"name","direction":"asc"}]' },
    { sort: "[]" },
    { visibility: "private" },
    { q: "wheat" },
    { q: " " },
    { page: "2" },
    ...(filter ? [filter] : []),
  ])("lets the browser fetch %o from URL state", async (view) => {
    await renderPage(view);
    expect(prefetched).toEqual([]);
  });
});
