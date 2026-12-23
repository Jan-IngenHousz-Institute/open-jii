import { render, screen } from "@/test/test-utils";
import { draftMode } from "next/headers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { loadLivePages } from "./live-pages";
import { PublicPage } from "./public-page";

vi.mock("@/components/navigation/public-header/public-header", () => ({
  PublicHeader: () => <nav aria-label="public header" />,
}));
vi.mock("./live-pages", () => ({ loadLivePages: vi.fn() }));
vi.mock("./public-footer", () => ({
  PublicFooter: (props: { preview: boolean; livePages: string[] }) => (
    <footer>
      {props.preview ? "draft footer" : "footer"}
      {props.livePages.map((page) => ` ${page}`)}
    </footer>
  ),
}));

describe("PublicPage", () => {
  beforeEach(() => void vi.mocked(loadLivePages).mockResolvedValue([]));

  it.each([
    [false, "footer"],
    [true, "draft footer"],
  ])(
    "puts the page between the public header and footer (drafts: %s)",
    async (isEnabled, footer) => {
      vi.mocked(draftMode).mockResolvedValue({ isEnabled } as never);
      render(await PublicPage({ locale: "en-US", footer: null, children: <h1>Plots</h1> }));
      expect(screen.getByRole("navigation", { name: "public header" })).toBeInTheDocument();
      expect(screen.getByRole("main")).toContainElement(screen.getByRole("heading"));
      expect(screen.getByRole("contentinfo").textContent).toBe(footer);
    },
  );

  it("tells the footer which pages are live", async () => {
    vi.mocked(draftMode).mockResolvedValue({ isEnabled: false } as never);
    vi.mocked(loadLivePages).mockResolvedValue(["/plots", "/assistant"]);
    render(await PublicPage({ locale: "en-US", footer: null, children: null }));
    expect(screen.getByRole("contentinfo").textContent).toBe("footer /plots /assistant");
  });
});
