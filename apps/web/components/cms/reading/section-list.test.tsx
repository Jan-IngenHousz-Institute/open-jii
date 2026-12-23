import { renderPublic } from "@/test/public-site";
import { fireEvent, screen } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { SectionList } from "./section-list";

vi.unmock("@repo/i18n");
vi.unmock("@repo/i18n/client");

const sections = [
  { id: "one", title: "One" },
  { id: "two", title: "Two" },
];

describe("the sections beside a text", () => {
  it("marks the one being read", () => {
    const tops: Record<string, number> = { one: 0, two: 5000 };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return { top: tops[this.id] ?? 0 } as DOMRect;
    });
    renderPublic(
      <>
        <SectionList sections={sections} />
        <h2 id="one">One</h2>
        <h2 id="two">Two</h2>
      </>,
    );
    expect(screen.getByRole("link", { current: "location" })).toHaveTextContent("One");
    tops.two = 100;
    fireEvent.scroll(window);
    expect(screen.getByRole("link", { current: "location" })).toHaveTextContent("Two");
  });

  it("leaves out a list of one", () => {
    renderPublic(<SectionList sections={sections.slice(0, 1)} />);
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("gives phones a folded list of a policy, but not of a post", () => {
    const { rerender } = renderPublic(<SectionList sections={sections} />);
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
    rerender(<SectionList sections={sections} onPhones />);
    expect(screen.getByRole("group")).toBeInTheDocument();
  });
});
