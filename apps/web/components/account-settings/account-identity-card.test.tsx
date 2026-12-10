import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";

import type { CreateUserProfileBody } from "@repo/api/domains/user/user.schema";

import { AccountIdentityCard } from "./account-identity-card";

vi.mock("@repo/auth/client", () => ({
  authClient: {
    useActiveOrganization: () => ({ data: { name: "Analytical Engines Inc." } }),
  },
}));

const profile: CreateUserProfileBody = {
  firstName: "Ada",
  lastName: "Lovelace",
  bio: "",
  activated: true,
  avatarUrl: "https://example.com/old.png",
};

function renderCard(values: Partial<CreateUserProfileBody> = {}, readOnly = false) {
  const onSaveName = vi.fn().mockResolvedValue(undefined);
  const onSaveAvatarUrl = vi.fn().mockResolvedValue(undefined);

  render(
    <AccountIdentityCard
      profile={{ ...profile, ...values }}
      email="ada@example.com"
      onSaveName={onSaveName}
      onSaveAvatarUrl={onSaveAvatarUrl}
      readOnly={readOnly}
    />,
  );

  return { onSaveName, onSaveAvatarUrl };
}

describe("AccountIdentityCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders identity details", () => {
    renderCard();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(screen.getByText("settings.status.active")).toBeInTheDocument();
  });

  it("opens no editor for the name or the Image URL when read-only", async () => {
    const user = userEvent.setup();
    const { onSaveName, onSaveAvatarUrl } = renderCard({}, true);

    await user.click(screen.getByText("Ada Lovelace"));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    await user.click(screen.getByText("https://example.com/old.png"));

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(onSaveName).not.toHaveBeenCalled();
    expect(onSaveAvatarUrl).not.toHaveBeenCalled();
  });

  it("shows no workspace chip, even when Better Auth reports an active organization", () => {
    renderCard();
    expect(screen.queryByText("Analytical Engines Inc.")).not.toBeInTheDocument();
    expect(screen.getByText("settings.status.active")).toBeInTheDocument();
  });

  it("names an account with no name by its address, shown once, with no raw key or initials", () => {
    renderCard({ firstName: "", lastName: "", avatarUrl: null });

    expect(screen.getAllByText("ada@example.com")).toHaveLength(1);
    expect(screen.queryByText(/emptyName/u)).not.toBeInTheDocument();
    expect(document.querySelector(".h-24.w-24")).toHaveTextContent(/^$/u);
  });

  it("saves name edits with the shared inline title interaction", async () => {
    const user = userEvent.setup();
    const { onSaveName } = renderCard();

    await user.click(screen.getByText("Ada Lovelace"));
    const input = screen.getByDisplayValue("Ada Lovelace");
    await user.clear(input);
    await user.type(input, "Grace Hopper");
    await user.click(screen.getByLabelText("Save"));

    await waitFor(() => expect(onSaveName).toHaveBeenCalledWith("Grace Hopper"));
  });

  it("renders and saves the avatar URL inline field", async () => {
    const user = userEvent.setup();
    const { onSaveAvatarUrl } = renderCard();

    await user.click(screen.getByText("https://example.com/old.png"));
    const input = screen.getByLabelText("settings.AccountIdentityCard.urlLabel");
    await user.clear(input);
    await user.type(input, "https://example.com/new.png");
    await user.click(screen.getByLabelText("settings.save"));

    await waitFor(() =>
      expect(onSaveAvatarUrl).toHaveBeenCalledWith("https://example.com/new.png"),
    );
  });

  it("shows an empty avatar URL state", () => {
    renderCard({ avatarUrl: null });
    expect(screen.getByText("settings.AccountIdentityCard.emptyUrl")).toBeInTheDocument();
  });

  it("leaves the Image URL field empty and previews the sign-in image when the profile has none", () => {
    render(
      <AccountIdentityCard
        profile={{ ...profile, avatarUrl: null }}
        email="ada@example.com"
        onSaveName={vi.fn()}
        onSaveAvatarUrl={vi.fn()}
        providerImage="https://provider.example.org/ada.png"
      />,
    );

    expect(screen.getByText("settings.AccountIdentityCard.emptyUrl")).toBeInTheDocument();
    expect(screen.queryByText("https://provider.example.org/ada.png")).not.toBeInTheDocument();
    expect(document.querySelector("img")).toHaveAttribute(
      "src",
      "https://provider.example.org/ada.png",
    );
  });

  // `Card` brings `py-6` and `gap-6`, which left a 24px band of card background
  // above the accent bar instead of running it along the card's top edge.
  it("runs the accent bar flush against the top of the card", () => {
    renderCard();

    const bar = document.body.querySelector('[class*="bg-gradient-to-r"]');
    const card = bar?.parentElement;
    expect(bar).not.toBeNull();
    expect(card).toHaveClass("py-0", "gap-0", "overflow-hidden");
    expect(card?.firstElementChild).toBe(bar);
  });
});
