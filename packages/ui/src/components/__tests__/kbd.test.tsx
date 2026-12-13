import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { Kbd } from "@repo/ui/components/kbd";

describe("Kbd", () => {
  it("renders its children inside a <kbd>", () => {
    render(<Kbd>⌘</Kbd>);
    const el = screen.getByText("⌘");
    expect(el.tagName).toBe("KBD");
  });
  it("preserves the outlined shortcut styling", () => {
    render(<Kbd variant="outlined">G D</Kbd>);
    expect(screen.getByText("G D").className).toBe("rounded border bg-muted px-2 py-1 text-xs");
  });
});
