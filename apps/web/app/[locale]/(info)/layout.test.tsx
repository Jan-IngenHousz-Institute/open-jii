import { createSession } from "@/test/factories";
import { render, screen } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { auth } from "~/app/actions/auth";
import { loadLivePages } from "~/components/cms/live-pages";
import { getContentfulClients } from "~/lib/contentful";

import Layout from "./layout";

const mockFooter = vi.fn();
const mockPublicHome = vi.fn();

vi.mock("@/components/navigation/public-header/public-header", () => ({
  PublicHeader: () => <nav aria-label="public header" />,
}));
vi.mock("~/components/cms/live-pages", () => ({ loadLivePages: vi.fn() }));
vi.mock("~/components/cms/public-footer", () => ({
  PublicFooter: (props: { footerData: { title: string } | null; livePages: string[] }) => (
    <footer>
      Public footer: {props.footerData?.title}
      <p>Live: {props.livePages.join(" ")}</p>
    </footer>
  ),
}));

vi.mock("@/components/navigation/public-navbar", () => ({
  PublicNavbar: () => <nav aria-label="main">navbar</nav>,
}));

vi.mock("~/components/cms/footer", () => ({
  HomeFooter: ({ livePages }: { livePages: string[] }) => (
    <footer>Footer, live: {livePages.join(" ") || "none"}</footer>
  ),
}));

describe("InfoGroupLayout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth).mockResolvedValue(null);
    mockFooter.mockResolvedValue({ footerCollection: { items: [{ links: [] }] } });
    mockPublicHome.mockResolvedValue({});
    vi.mocked(loadLivePages).mockResolvedValue([]);
    vi.mocked(getContentfulClients).mockResolvedValue({
      client: { footer: mockFooter, publicHome: mockPublicHome },
      previewClient: { footer: mockFooter, publicHome: mockPublicHome },
    } as never);
  });

  const renderLayout = async (session: unknown = null) => {
    vi.mocked(auth).mockResolvedValue(session as never);
    const ui = await Layout({
      children: <div data-testid="child">Child content</div>,
      params: Promise.resolve({ locale: "en-US" }),
    });
    return render(ui);
  };

  it("renders children within navbar and footer", async () => {
    await renderLayout();
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    expect(screen.getByTestId("child")).toHaveTextContent("Child content");
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Footer, live: none");
    expect(screen.getByRole("main").closest(".public-site")).toBeNull();
  });

  it("never reads the session on the server, so the pages under it can be cached", async () => {
    await renderLayout(createSession());
    expect(auth).not.toHaveBeenCalled();
  });

  it("renders children without footer when Contentful throws", async () => {
    mockFooter.mockRejectedValue(new Error("Contentful 500"));
    await renderLayout();
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    expect(screen.getByTestId("child")).toHaveTextContent("Child content");
    expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
  });

  it("takes the new header and footer once the new home page is published", async () => {
    mockPublicHome.mockResolvedValue({
      pageHomeHeroCollection: { items: [{ headline: "Collect" }] },
      pageHomeFeaturesCollection: {
        items: [{ sectionsCollection: { items: [{ title: "Measure" }] } }],
      },
      footerCollection: { items: [{ title: "Free" }] },
    });
    vi.mocked(loadLivePages).mockResolvedValue(["/product", "/assistant"]);
    await renderLayout();
    expect(screen.getByText("Live: /product /assistant")).toBeInTheDocument();
    expect(screen.getAllByRole("navigation")).toEqual([
      screen.getByRole("navigation", { name: "public header" }),
    ]);
    expect(screen.getByRole("contentinfo")).toHaveTextContent("Public footer: Free");
    expect(mockFooter).not.toHaveBeenCalled();
    const main = screen.getByRole("main");
    expect(main).toContainElement(screen.getByTestId("child"));
    expect(main.closest(".public-site")).not.toBeNull();
  });
});
