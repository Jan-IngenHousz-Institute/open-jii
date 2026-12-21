import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { ProfileInformationCard } from "./profile-information-card";
import type { EditableProfile } from "./profile-information-card";

const profile: EditableProfile = {
  firstName: "Ada",
  lastName: "Lovelace",
  bio: "Math enjoyer",
  activated: true,
  avatarUrl: null,
  position: null,
  affiliation: null,
  affiliationRor: null,
  country: null,
  links: [],
  researchInterests: [],
};

function setup(values: Partial<EditableProfile> = {}, readOnly = false) {
  const onSaveBio = vi.fn().mockResolvedValue(undefined);
  const onSaveFields = vi.fn().mockResolvedValue(undefined);

  render(
    <ProfileInformationCard
      profile={{ ...profile, ...values }}
      onSaveBio={onSaveBio}
      onSaveFields={onSaveFields}
      onPickAffiliation={vi.fn()}
      readOnly={readOnly}
    />,
  );

  return { onSaveBio, onSaveFields };
}

describe("ProfileInformationCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders profile information", () => {
    setup();
    expect(screen.getByText("settings.ProfileInformationCard.title")).toBeInTheDocument();
    expect(screen.getByText("Math enjoyer")).toBeInTheDocument();
    expect(
      screen.getByText("settings.ProfileInformationCard.title").closest(".ph-no-capture"),
    ).toBeInTheDocument();
  });

  it("saves bio inline", async () => {
    const user = userEvent.setup();
    const { onSaveBio } = setup();

    await user.click(screen.getByText("Math enjoyer"));
    const input = screen.getByLabelText("settings.ProfileInformationCard.bio");
    await user.clear(input);
    await user.type(input, "New bio");
    await user.click(screen.getByLabelText("settings.save"));

    await waitFor(() => expect(onSaveBio).toHaveBeenCalledWith("New bio"));
  });

  it("shows each line with its hidden name, then the interests, the links and the bio", () => {
    setup({
      position: "Lab manager",
      affiliation: "KNUST",
      country: "GH",
      researchInterests: ["cowpea"],
      links: [{ label: "Lab", url: "https://knust.edu.gh/x" }],
    });

    expect(
      screen.getByRole("button", {
        name: "settings.ProfileInformationCard.positionLabel: Lab manager",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "settings.ProfileInformationCard.affiliationLabel: KNUST",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "settings.ProfileInformationCard.countryLabel: Ghana" }),
    ).toBeInTheDocument();
    expect(screen.getByText("cowpea")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://knust.edu.gh/x" })).toBeInTheDocument();
  });

  describe("the affiliation's ROR chip", () => {
    const renderCard = (values: Partial<EditableProfile>) =>
      render(
        <ProfileInformationCard
          profile={{ ...profile, ...values }}
          onSaveBio={vi.fn()}
          onSaveFields={vi.fn()}
          onPickAffiliation={vi.fn()}
        />,
      );

    it("links the ROR record beside the affiliation, outside the line that opens the editor", async () => {
      const user = userEvent.setup();
      const { container } = renderCard({
        affiliation: "Wageningen University & Research",
        affiliationRor: "04qw24q55",
      });
      const card = within(container);

      const chip = card.getByRole("link", {
        name: "organizations.ror.chipLabel:Wageningen University & Research",
      });
      expect(chip).toHaveAttribute("href", "https://ror.org/04qw24q55");
      expect(chip).toHaveAttribute("target", "_blank");
      const line = card.getByRole("button", {
        name: "settings.ProfileInformationCard.affiliationLabel: Wageningen University & Research",
      });
      expect(line).not.toContainElement(chip);

      await user.click(chip);
      expect(card.queryByRole("textbox")).toBeNull();
    });

    it("is absent while the affiliation has no identifier", () => {
      const { container } = renderCard({ affiliation: "KNUST", affiliationRor: null });

      expect(within(container).queryByRole("link", { name: /chipLabel/ })).toBeNull();
    });

    it("shows on a deactivated account's read-only line too", () => {
      const { container } = render(
        <ProfileInformationCard
          profile={{ ...profile, affiliation: "KNUST", affiliationRor: "04qw24q55" }}
          onSaveBio={vi.fn()}
          onSaveFields={vi.fn()}
          onPickAffiliation={vi.fn()}
          readOnly
        />,
      );

      expect(
        within(container).getByRole("link", { name: "organizations.ror.chipLabel:KNUST" }),
      ).toBeInTheDocument();
    });
  });

  it("saves a changed affiliation as that field alone", async () => {
    const user = userEvent.setup();
    const { onSaveFields } = setup({ affiliation: "KNUST" });

    await user.click(
      screen.getByRole("button", {
        name: "settings.ProfileInformationCard.affiliationLabel: KNUST",
      }),
    );
    const input = screen.getByLabelText("settings.ProfileInformationCard.affiliationLabel");
    await user.clear(input);
    await user.type(input, "University of Ghana{Enter}");

    await waitFor(() =>
      expect(onSaveFields).toHaveBeenCalledWith({ affiliation: "University of Ghana" }),
    );
  });

  it("saves an added interest with the list it was added to", async () => {
    const user = userEvent.setup();
    const { onSaveFields } = setup({ researchInterests: ["cowpea"] });

    await user.click(
      screen.getByRole("button", { name: "settings.ProfileInformationCard.addInterest" }),
    );
    await user.type(
      screen.getByLabelText("settings.ProfileInformationCard.addInterest"),
      "rice{Enter}",
    );

    await waitFor(() =>
      expect(onSaveFields).toHaveBeenCalledWith({
        researchInterests: ["cowpea", "rice"],
        expectedResearchInterests: ["cowpea"],
      }),
    );
  });

  it("saves the links with the list the editor opened with", async () => {
    const user = userEvent.setup();
    const lab = { label: "Lab", url: "https://lab.example.org" };
    const { onSaveFields } = setup({ links: [lab] });

    await user.click(
      screen.getByRole("button", { name: /settings\.ProfileInformationCard\.linksHeading/ }),
    );
    await user.click(
      screen.getByRole("button", { name: "settings.ProfileInformationCard.removeLinkNamed:Lab" }),
    );
    await user.click(screen.getByRole("button", { name: "settings.save" }));

    await waitFor(() =>
      expect(onSaveFields).toHaveBeenCalledWith({ links: [], expectedLinks: [lab] }),
    );
  });

  it("says why and opens no editor while the account is deactivated", async () => {
    const user = userEvent.setup();
    const { onSaveBio, onSaveFields } = setup(
      {
        position: "Lab manager",
        country: "GH",
        researchInterests: ["cowpea"],
        links: [{ label: "Lab", url: "https://knust.edu.gh/x" }],
      },
      true,
    );

    expect(
      screen.getByText("settings.ProfileInformationCard.deactivatedNotice"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    await user.click(screen.getByText("Lab manager"));
    await user.click(screen.getByText("Math enjoyer"));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("cowpea")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "https://knust.edu.gh/x" })).toBeInTheDocument();
    expect(onSaveBio).not.toHaveBeenCalled();
    expect(onSaveFields).not.toHaveBeenCalled();
  });

  it("shows no notice while the account is active", () => {
    setup();
    expect(
      screen.queryByText("settings.ProfileInformationCard.deactivatedNotice"),
    ).not.toBeInTheDocument();
  });

  it("renders empty states", () => {
    setup({ bio: "" });
    expect(screen.getByText("settings.ProfileInformationCard.emptyBio")).toHaveClass(
      "text-muted-foreground",
      "italic",
    );
  });
});
