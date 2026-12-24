import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { useCreateRequest } from "@/components/shortcuts/create-request";
import { render, renderHook, screen, userEvent } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import { describe, it, expect, vi } from "vitest";

import { SidebarProvider } from "@repo/ui/components/sidebar";

import { PlatformHeaderDetail, PlatformHeaderProvider } from "./platform-header-context";
import { OPEN_DEVICE_BULK_REGISTER_EVENT } from "./platform-header-events";
import { SiteHeader } from "./site-header";

function renderHeader(
  pathname: string,
  detail?: { href: string; label: string },
  { isCalibrationEnabled = false } = {},
) {
  vi.mocked(usePathname).mockReturnValue(pathname);
  return render(
    <CalibrationFlagProvider isEnabled={isCalibrationEnabled}>
      <SidebarProvider>
        <PlatformHeaderProvider>
          <SiteHeader locale="en" />
          {detail && <PlatformHeaderDetail {...detail} />}
        </PlatformHeaderProvider>
      </SidebarProvider>
    </CalibrationFlagProvider>,
  );
}

describe("SiteHeader", () => {
  it("renders the sidebar trigger inside a compact 48px header", () => {
    renderHeader("/en/platform/experiments");

    expect(screen.getByRole("button", { name: "Toggle Sidebar" })).toBeInTheDocument();
    const header = screen.getByRole("banner");
    expect(header).toHaveClass("h-12", "before:-top-2", "before:h-2", "before:bg-background");
    expect(header.className).not.toContain("rounded-t-xl");
    expect(header).toHaveStyle({
      top: "calc(var(--banner-offset, 0px) + var(--sidebar-inset-offset, 0px))",
    });
  });

  it("labels the current section", () => {
    renderHeader("/en/platform/experiments");

    expect(screen.getByRole("heading", { level: 1, name: "sidebar.experiments" })).toContainElement(
      screen.getByRole("link", { name: "sidebar.experiments" }),
    );
  });

  it("keeps the stable section label on detail routes", () => {
    renderHeader("/en/platform/macros/macro-123");

    expect(screen.getByRole("heading", { level: 1, name: "sidebar.macros" })).toBeInTheDocument();
  });

  it("shows a clickable section and entity title breadcrumb when the detail layout registers it", async () => {
    renderHeader("/en/platform/experiments/experiment-123", {
      href: "/en/platform/experiments/experiment-123",
      label: "Long-running canopy study",
    });

    expect(await screen.findByRole("navigation", { name: "navigation.breadcrumbs" })).toBeVisible();
    expect(screen.getByRole("link", { name: "sidebar.experiments" })).toHaveAttribute(
      "href",
      "/en/platform/experiments",
    );
    expect(screen.getByRole("link", { name: "Long-running canopy study" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("moves the create action into the header with a plus icon", () => {
    renderHeader("/en/platform/experiments");

    const create = screen.getByRole("link", { name: "experiments.create" });
    expect(create).toHaveAttribute("href", "/en/platform/experiments/new");
    expect(create.querySelector("svg")).toBeInTheDocument();
  });

  it("keeps archive and transfer quick actions reachable as icon buttons on narrow screens", () => {
    renderHeader("/en/platform/experiments");

    const archive = screen.getByRole("link", { name: "experiments.viewArchived" });
    const transfer = screen.getByRole("link", { name: "transferRequest.title" });

    expect(archive).not.toHaveClass("hidden");
    expect(transfer).not.toHaveClass("hidden");
    expect(archive.querySelector("svg")).toBeInTheDocument();
    expect(transfer.querySelector("svg")).toBeInTheDocument();
  });

  // Three actions beside an open sidebar left the section label ~30px at md,
  // rendering it as "E..", so both text labels wait for lg.
  it("holds the experiments action labels back until lg", () => {
    renderHeader("/en/platform/experiments");

    const archive = screen.getByRole("link", { name: "experiments.viewArchived" });
    const transfer = screen.getByRole("link", { name: "transferRequest.title" });

    for (const action of [archive, transfer]) {
      const label = action.querySelector("span");
      expect(label).toHaveClass("hidden", "lg:inline");
      expect(label?.className).not.toMatch(/\bmd:inline\b/);
    }
  });

  it("uses plus icons for both device registration actions", () => {
    renderHeader("/en/platform/devices");

    const bulkRegister = screen.getByRole("button", { name: "iot.devices.bulkDialog.open" });
    const register = screen.getByRole("button", { name: "iot.devices.register" });

    expect(bulkRegister.querySelector("svg")).toBeInTheDocument();
    expect(register.querySelector("svg")).toBeInTheDocument();
  });

  it("offers Flash a unit beside both device registration actions", () => {
    renderHeader("/en/platform/devices");

    const flashUnit = screen.getByRole("link", { name: "iot.devices.flashUnit.open" });

    expect(flashUnit).toHaveAttribute("href", "/en/platform/devices/flash");
    expect(flashUnit.querySelector("svg")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "iot.devices.register" })).toBeInTheDocument();
  });

  it("opens the bulk register dialog from the devices header", async () => {
    const user = userEvent.setup();
    const handler = vi.fn();
    window.addEventListener(OPEN_DEVICE_BULK_REGISTER_EVENT, handler);
    renderHeader("/en/platform/devices");

    await user.click(screen.getByRole("button", { name: "iot.devices.bulkDialog.open" }));

    expect(handler).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_DEVICE_BULK_REGISTER_EVENT, handler);
  });

  // A calibration is created in place rather than on a form page, so the header's action
  // is an event the library listens for, as the workbooks list does.
  it("gives the calibration library a create action with a plus icon", () => {
    renderHeader("/en/platform/calibrations", undefined, { isCalibrationEnabled: true });

    const create = screen.getByRole("button", { name: "iot.calibration.library.create" });
    expect(create.querySelector("svg")).toBeInTheDocument();
  });

  it.each([
    ["/en/platform/workbooks", "workbooks", "workbooks.create"],
    ["/en/platform/devices", "devices", "iot.devices.register"],
    ["/en/platform/calibrations", "calibrations", "iot.calibration.library.create"],
  ] as const)(
    "opens the dialog on %s in place from its header button",
    async (pathname, section, label) => {
      const user = userEvent.setup();
      const open = vi.fn();
      renderHook(() => useCreateRequest(section, open));
      const { router } = renderHeader(pathname, undefined, { isCalibrationEnabled: true });

      await user.click(screen.getByRole("button", { name: label }));

      expect(open).toHaveBeenCalledTimes(1);
      expect(router.push).not.toHaveBeenCalled();
    },
  );

  it("offers no calibration create action while calibration is flagged off", () => {
    renderHeader("/en/platform/calibrations");

    expect(screen.queryByRole("button", { name: "iot.calibration.library.create" })).toBeNull();
  });

  it("labels the account section", () => {
    renderHeader("/en/platform/account");

    expect(screen.getByRole("heading", { level: 1, name: "auth.account" })).toBeInTheDocument();
  });

  it("falls back to the dashboard label at the platform root", () => {
    renderHeader("/en/platform");

    expect(screen.getByRole("heading", { level: 1, name: "dashboard.title" })).toBeInTheDocument();
  });

  it.each([
    ["/en/platform/experiments-archive/experiment-123", "experiments.archiveTitle"],
    ["/en/platform/transfer-request/history", "transferRequest.title"],
  ])("labels platform route trees that are not in the main sidebar", (pathname, label) => {
    renderHeader(pathname);

    expect(screen.getByRole("heading", { level: 1, name: label })).toBeInTheDocument();
    expect(screen.queryByText("dashboard.title")).not.toBeInTheDocument();
  });
});
