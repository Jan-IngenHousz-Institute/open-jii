import { render, screen } from "@/test/test-utils";
import { renderToString } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";

import { CommandKHint, KbdSequence } from "./kbd";

describe("KbdSequence", () => {
  it("renders one Kbd per key", () => {
    render(<KbdSequence keys={["G", "E"]} />);
    expect(screen.getByText("G").tagName).toBe("KBD");
    expect(screen.getByText("E").tagName).toBe("KBD");
  });
});

describe("CommandKHint", () => {
  it("renders the K key alongside a modifier glyph", () => {
    const platform = vi.spyOn(window.navigator, "platform", "get").mockReturnValue("Win32");
    try {
      expect(renderToString(<CommandKHint />)).toContain("⌘");
      render(<CommandKHint />);
      expect(screen.getByText("K").tagName).toBe("KBD");
      expect(screen.getByText("Ctrl")).toBeInTheDocument();
    } finally {
      platform.mockRestore();
    }
  });
});
