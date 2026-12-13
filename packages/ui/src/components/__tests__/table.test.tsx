import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ScrollRegion } from "@repo/ui/components/scroll-region";
import { Table } from "@repo/ui/components/table";

it("keeps a standalone scroll region keyboard accessible without an extra wrapper", () => {
  expect(renderToStaticMarkup(<ScrollRegion label="Example">CSV</ScrollRegion>)).toBe(
    '<section aria-label="Example" tabindex="0" class="min-w-0 overflow-auto">CSV</section>',
  );
});

describe("Table", () => {
  it("preserves the default markup without a scroll label", () => {
    expect(renderToStaticMarkup(<Table />)).toBe(
      '<div class="relative w-full overflow-x-auto"><table class="w-full caption-bottom text-sm"></table></div>',
    );
  });

  it("skips a blank label", () => {
    render(<Table scrollRegionLabel="  " />);
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });

  it("makes the named scroll region focusable and keeps the ref on the table", () => {
    const ref = createRef<HTMLTableElement>();
    render(<Table ref={ref} scrollRegionLabel="Results" />);
    const region = screen.getByRole("region", { name: "Results" });
    expect(region).toHaveAttribute("tabindex", "0");
    region.focus();
    expect(region).toHaveFocus();
    expect(region).toContainElement(screen.getByRole("table"));
    expect(ref.current).toBe(screen.getByRole("table"));
  });
});
