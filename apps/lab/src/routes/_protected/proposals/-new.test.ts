import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: "user",
  component: (() => null) as () => React.ReactNode,
}));
vi.mock("@tanstack/react-query", () => ({
  queryOptions: (options: unknown) => options,
  useSuspenseQuery: () => ({ data: { parameters: null } }),
}));
vi.mock("../../../modules/equipment/presentation/proposals.functions.ts", () => ({}));
vi.mock("../../../modules/equipment/presentation/proposals-query.ts", () => ({
  proposalCatalogueQueryFor: () => ({}),
}));
vi.mock("../../../components/proposal-wizard.tsx", () => ({
  ProposalWizard: () => "Wizard should not open",
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: () => React.ReactNode }) => {
    state.component = options.component;
    return {
      ...options,
      useSearch: () => ({}),
      useNavigate: () => vi.fn(),
      useRouteContext: () => ({
        session: {
          user: {
            id: "researcher",
            role: state.role,
            accessStatus: "approved",
          },
        },
      }),
    };
  },
  Link: ({ to, children }: { to: string; children: React.ReactNode }) =>
    h("a", { href: to }, children),
}));
import "./new.tsx";

it("explains missing setup and links only administrators to kit rules", () => {
  for (const role of ["user", "admin", "user,admin", "superadmin"]) {
    state.role = role;
    const html = renderToStaticMarkup(h(state.component));
    expect(html).toContain("Kit parameters haven&#x27;t been set up");
    expect(html.includes('href="/admin/kit-rules"')).toBe(role.split(",").includes("admin"));
    expect(html.includes("reference bootstrap")).toBe(role.split(",").includes("admin"));
    expect(html.includes("pnpm run db:bootstrap")).toBe(role.split(",").includes("admin"));
    expect(html).not.toContain("Wizard should not open");
  }
});
