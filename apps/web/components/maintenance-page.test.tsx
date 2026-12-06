import { browserHandlesLinkClick, renderWithLinkRouter } from "@/test/next-link-navigation";
import { screen } from "@/test/test-utils";
import { beforeEach, describe, it, expect, vi } from "vitest";

import type { MaintenancePage as MaintenancePageComponent } from "./maintenance-page";

let MaintenancePage: typeof MaintenancePageComponent;

beforeEach(async () => {
  vi.resetModules();
  ({ MaintenancePage } = await import("./maintenance-page"));
});

describe("MaintenancePage", () => {
  it("renders the maintenance message and a link home", () => {
    const { push } = renderWithLinkRouter(<MaintenancePage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/we'll be back soon/i);
    expect(screen.getByText(/performing maintenance/i)).toBeInTheDocument();
    const home = screen.getByRole("link", { name: /openjii/i });
    expect(home).toHaveAttribute("href", "/");
    expect(browserHandlesLinkClick(home)).toBe(false);
    expect(push).toHaveBeenCalledWith("/", "/", expect.anything());
  });

  it("links home with a document navigation during an app request", () => {
    window.history.replaceState(null, "", "/en-US/login?sig=example&ba_param=exp");
    const { push } = renderWithLinkRouter(<MaintenancePage />);

    const home = screen.getByRole("link", { name: /openjii/i });
    expect(home).toHaveAttribute("href", "/");
    expect(browserHandlesLinkClick(home)).toBe(true);
    expect(push).not.toHaveBeenCalled();
  });
});
