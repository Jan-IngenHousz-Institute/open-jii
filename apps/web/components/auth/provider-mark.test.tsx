import { render } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { Button } from "@repo/ui/components/button";

import { ProviderMark } from "./provider-mark";

describe("<ProviderMark />", () => {
  it("draws ORCID's icon with white letters on the green disc", () => {
    const { container } = render(<ProviderMark id="orcid" size={20} />);
    const svg = container.querySelector("svg");

    expect([svg?.style.width, svg?.style.height]).toEqual(["20px", "20px"]);
    expect(svg?.querySelector('path[fill="#A6CE39"]')).toBeInTheDocument();
    expect(svg?.querySelector('g[fill="#FFFFFF"]')).toBeInTheDocument();
  });

  // Button shrinks an svg without a size class to 16px; an inline size outranks that rule.
  it.each(["github", "orcid"])("sizes the %s mark inline, so a Button keeps it at 24px", (id) => {
    const { container } = render(
      <Button>
        <ProviderMark id={id} />
      </Button>,
    );

    const svg = container.querySelector("svg");

    expect([svg?.style.width, svg?.style.height]).toEqual(["24px", "24px"]);
  });
});
