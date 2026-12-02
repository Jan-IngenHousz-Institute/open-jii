import { render, screen } from "@/test/test-utils";
import type { ComponentProps } from "react";
import { describe, it, expect, vi } from "vitest";

import { MaintenancePage } from "./maintenance-page";

vi.mock("next/link", () => ({
  default: (props: ComponentProps<"a">) => <a {...props} data-router-link="true" />,
}));

describe("MaintenancePage", () => {
  it("renders the maintenance message and a link home", () => {
    render(<MaintenancePage />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/we'll be back soon/i);
    expect(screen.getByText(/performing maintenance/i)).toBeInTheDocument();
    const home = screen.getByRole("link", { name: /openjii/i });
    expect(home).toHaveAttribute("href", "/");
    expect(home).toHaveAttribute("data-router-link", "true");
  });

  it("links home with a document navigation during an app request", () => {
    window.history.replaceState(null, "", "/en-US/oauth/consent?sig=example&ba_param=exp");
    render(<MaintenancePage />);

    const home = screen.getByRole("link", { name: /openjii/i });
    expect(home).toHaveAttribute("href", "/");
    expect(home).not.toHaveAttribute("data-router-link");
  });
});
