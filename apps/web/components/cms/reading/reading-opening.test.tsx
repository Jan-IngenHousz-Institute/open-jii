import { renderPublic } from "@/test/public-site";
import { screen } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { ReadingOpening } from "./reading-opening";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const picture = (contentType: string, width: number, height: number) => ({
  __typename: "Asset" as const,
  sys: { id: "cover" },
  title: "Cover",
  description: "A field",
  url: "https://images.ctfassets.net/cover",
  contentType,
  width,
  height,
});
const show = (cover: ReturnType<typeof picture> | null) =>
  renderPublic(
    <ReadingOpening entryId="post" title="A post" summary="In short" picture={cover}>
      <p>Ada</p>
    </ReadingOpening>,
  ).container.querySelector<HTMLElement>("[data-public-opening]")?.dataset.publicOpening;

describe("the top of a post", () => {
  it.each([
    ["a large photo", picture("image/jpeg", 6000, 4000), "photo"],
    ["a photo that is just large enough", picture("image/webp", 2400, 1600), "photo"],
    ["a small photo", picture("image/webp", 1600, 1068), "page"],
    ["a large screenshot", picture("image/png", 2880, 1800), "page"],
    ["a drawing", picture("image/svg+xml", 1104, 400), "page"],
    ["no picture", null, "page"],
  ])("opens %s", (_name, cover, opening) => {
    expect(show(cover)).toBe(opening);
    expect(screen.getByRole("heading", { level: 1, name: "A post" })).toBeInTheDocument();
    expect(screen.getByText("In short")).toBeInTheDocument();
    expect(screen.getByText("Ada")).toBeInTheDocument();
  });

  it("asks a drawing for its light and its dark version, and never cuts it", () => {
    show(picture("image/svg+xml", 1104, 400));
    const [light, dark] = screen.getAllByAltText("A field");
    expect(light).toHaveAttribute("src", "https://images.ctfassets.net/cover#light");
    expect(light).toHaveClass("object-fill", "dark:hidden");
    expect(dark).toHaveAttribute("src", "https://images.ctfassets.net/cover#dark");
    expect(dark).toHaveClass("object-fill", "hidden", "dark:block");
  });
});
