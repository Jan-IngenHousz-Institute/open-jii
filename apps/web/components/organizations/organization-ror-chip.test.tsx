import { render, within } from "@/test/test-utils";
import { describe, expect, it } from "vitest";

import { OrganizationRorChip } from "./organization-ror-chip";

describe("<OrganizationRorChip />", () => {
  it("links to the ROR record in a new tab, named for the organization", () => {
    const { container } = render(
      <OrganizationRorChip rorId="04qw24q55" organizationName="Wageningen University & Research" />,
    );

    const chip = within(container).getByRole("link", {
      name: "organizations.ror.chipLabel:Wageningen University & Research",
    });
    expect(chip).toHaveAttribute("href", "https://ror.org/04qw24q55");
    expect(chip).toHaveAttribute("target", "_blank");
    expect(chip).toHaveAttribute("rel", "noopener noreferrer");
    expect(chip).toHaveTextContent("organizations.ror.chip");
  });
});
