import { CalibrationFlagProvider } from "@/components/calibrations/calibration-flag-context";
import { ListFilterBar } from "@/components/list-filter-bar";
import { render, screen, userEvent } from "@/test/test-utils";
import { CircleDashed } from "lucide-react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { ListFilter } from "@repo/ui/components/list-filter-menu";
import { SidebarProvider } from "@repo/ui/components/sidebar";

import { ShortcutsRoot } from "./shortcuts-root";

function FilteredList({ onClear }: { onClear: () => void }) {
  const [selected, setSelected] = useState<string[]>(["draft"]);
  const filters: ListFilter[] = [
    {
      key: "status",
      label: "Status",
      icon: CircleDashed,
      options: [
        { value: "draft", label: "Draft" },
        { value: "active", label: "Active" },
      ],
      selected,
      onChange: setSelected,
    },
  ];
  return (
    <div data-shortcut-list="">
      <ListFilterBar
        search={<input aria-label="Search" data-inline-search="" />}
        filters={filters}
        onClearFilters={() => {
          onClear();
          setSelected([]);
        }}
      />
    </div>
  );
}

function renderList() {
  const onClear = vi.fn();
  const user = userEvent.setup();
  render(
    <SidebarProvider>
      <CalibrationFlagProvider isEnabled={false}>
        <FilteredList onClear={onClear} />
        <ShortcutsRoot locale="en-US" />
      </CalibrationFlagProvider>
    </SidebarProvider>,
  );
  return { onClear, user };
}

const filterTrigger = () => screen.getByRole("button", { name: /common\.filter/u });

describe("X while the filter controls have focus", () => {
  it("clears the filters from the focused filter button", async () => {
    const { onClear, user } = renderList();
    await user.keyboard("f");
    expect(filterTrigger()).toHaveFocus();

    await user.keyboard("x");

    expect(onClear).toHaveBeenCalledOnce();
  });

  it("clears the filters and closes the open filter menu", async () => {
    const { onClear, user } = renderList();
    await user.click(filterTrigger());
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.keyboard("x");

    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("clears the filters and closes a filter's value list opened from the menu", async () => {
    const { onClear, user } = renderList();
    await user.click(filterTrigger());
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("option", { name: /Active/u })).toBeInTheDocument();

    await user.keyboard("x");

    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("clears the filters and closes the value list opened from a chip", async () => {
    const { onClear, user } = renderList();
    await user.click(screen.getByRole("button", { name: "Draft" }));
    expect(screen.getByRole("option", { name: /Active/u })).toBeInTheDocument();

    await user.keyboard("x");

    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps X as a letter in the search field", async () => {
    const { onClear, user } = renderList();
    await user.click(screen.getByRole("textbox", { name: "Search" }));

    await user.keyboard("x");

    expect(onClear).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveValue("x");
  });
});
