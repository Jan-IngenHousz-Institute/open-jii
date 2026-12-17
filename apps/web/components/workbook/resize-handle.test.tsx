import { fireEvent, render, screen, userEvent } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { LayoutScope, useLayoutFlag, useLayoutPreferences } from "./layout-preferences";
import { ResizeHandle } from "./resize-handle";

function Panels({ name, visible = true }: { name: string | null; visible?: boolean }) {
  const scope = useLayoutPreferences(name);
  if (!visible) return null;
  return (
    <LayoutScope.Provider value={scope}>
      <div data-testid="panels">
        <ResizeHandle
          label="Inspector"
          variable="--width"
          axis="x"
          side="after"
          min={200}
          max={700}
        />
        <div data-testid="inspector" />
      </div>
    </LayoutScope.Provider>
  );
}

function panes(name: string) {
  return <Panels name={name} />;
}

function Toggle() {
  const scope = useLayoutPreferences("other-tab");
  const [hidden, toggle] = useLayoutFlag(scope, "hidden");
  return (
    <button aria-pressed={hidden} onClick={toggle}>
      Hide
    </button>
  );
}

describe("Workbook divider", () => {
  it("accepts changes from another tab even after a local toggle", async () => {
    render(<Toggle />);
    const button = screen.getByRole("button");
    await userEvent.setup().click(button);
    expect(button).toHaveAttribute("aria-pressed", "true");
    localStorage.setItem("other-tab:hidden", "0");
    fireEvent(window, new StorageEvent("storage", { key: "other-tab:hidden" }));
    expect(button).toHaveAttribute("aria-pressed", "false");
    localStorage.removeItem("other-tab:hidden");
  });

  it("uses the adjacent panel's width, clamps, remembers per scope and resets", async () => {
    const user = userEvent.setup();
    const { rerender } = render(panes("one"));
    const divider = screen.getByRole("separator", { name: "Inspector" });
    const width = () => screen.getByTestId("panels").style.getPropertyValue("--width");
    vi.spyOn(screen.getByTestId("inspector"), "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 320, 500),
    );
    divider.focus();
    await user.keyboard("{ArrowLeft}");
    expect(width()).toBe("336px");
    rerender(panes("two"));
    expect(width()).toBe("");
    await user.keyboard("{End}");
    expect(width()).toBe("700px");
    rerender(panes("one"));
    expect(width()).toBe("336px");
    await user.keyboard("{Enter}");
    expect(width()).toBe("");
    rerender(panes("two"));
    expect(width()).toBe("700px");
    await user.dblClick(divider);
    expect(width()).toBe("");
    rerender(panes("one"));
    expect(width()).toBe("");
  });

  it.each(["disabled", null])(
    "remembers a hidden panel without browser storage (%s)",
    async (name) => {
      const user = userEvent.setup();
      const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("disabled");
      });
      try {
        const { rerender } = render(<Panels name={name} />);
        screen.getByRole("separator").focus();
        await user.keyboard("{Home}");
        rerender(<Panels name={name} visible={false} />);
        rerender(<Panels name={name} />);
        expect(screen.getByTestId("panels").style.getPropertyValue("--width")).toBe("200px");
      } finally {
        storage.mockRestore();
      }
    },
  );
});
