import {
  createMyOrganization,
  createSession,
  createUserProfile,
  createUserProfileResponse,
} from "@/test/factories";
import { API_URL } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import {
  createTestQueryClient,
  render,
  screen,
  userEvent,
  waitFor,
  within,
} from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";

import { contract } from "@repo/api/contract";
import type { CreateUserProfileBody } from "@repo/api/domains/user/user.schema";
import { useSession } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { AccountSettings } from "./account-settings";
import type { EditableProfile, ProfileFieldsUpdate } from "./profile-information-card";

// What a card's editor sees when a save fails: the promise it awaits rejects.
const { saveRejected } = vi.hoisted(() => ({ saveRejected: vi.fn() }));

vi.mock("./danger-zone/danger-zone-card", () => ({
  DangerZoneCard: ({ profile }: { profile: CreateUserProfileBody }) => (
    <div data-testid="danger-zone-card">{profile.avatarUrl ?? ""}</div>
  ),
}));

vi.mock("../error-display", () => ({
  ErrorDisplay: ({ title }: { title: string }) => <div data-testid="error-display">{title}</div>,
}));

vi.mock("./account-identity-card", () => ({
  AccountIdentityCard: ({
    profile,
    email,
    onSaveName,
    onSaveAvatarUrl,
    readOnly,
  }: {
    profile: CreateUserProfileBody;
    email?: string | null;
    onSaveName: (displayName: string) => Promise<void>;
    onSaveAvatarUrl: (avatarUrl: string) => Promise<void>;
    readOnly?: boolean;
  }) => (
    <div data-testid="profile-picture-card" data-readonly={String(!!readOnly)}>
      <span data-testid="avatarUrl">{profile.avatarUrl ?? ""}</span>
      <span data-testid="email">{email ?? ""}</span>
      <button type="button" onClick={() => void onSaveName("Grace Hopper")}>
        save-name
      </button>
      <button
        type="button"
        onClick={() => void onSaveAvatarUrl("https://example.com/new-avatar.png")}
      >
        save-avatar
      </button>
    </div>
  ),
}));

vi.mock("./profile-information-card", () => ({
  ProfileInformationCard: ({
    profile,
    onSaveBio,
    onSaveFields,
    readOnly,
  }: {
    profile: EditableProfile;
    onSaveBio: (bio: string) => Promise<void>;
    onSaveFields: (fields: ProfileFieldsUpdate) => Promise<void>;
    readOnly?: boolean;
  }) => (
    <div data-testid="profile-information-card" data-readonly={String(!!readOnly)}>
      <span data-testid="firstName">{profile.firstName}</span>
      <span data-testid="lastName">{profile.lastName}</span>
      <span data-testid="bio">{profile.bio ?? ""}</span>
      <span data-testid="affiliation">{profile.affiliation ?? ""}</span>
      <button type="button" onClick={() => onSaveBio("Updated bio").catch(saveRejected)}>
        save-bio
      </button>
      {Object.entries(fieldEdits).map(([field, value]) => (
        <button
          key={field}
          type="button"
          onClick={() => onSaveFields({ [field]: value }).catch(saveRejected)}
        >
          {`save-${field}`}
        </button>
      ))}
    </div>
  ),
}));

const fieldEdits = {
  position: "Lab manager",
  affiliation: "Kwame Nkrumah University of Science and Technology",
  country: "GH",
  links: [{ label: "Lab", url: "https://knust.edu.gh/x" }],
  researchInterests: ["cowpea", "drought tolerance"],
};

vi.mock("./newsletter-subscription-card", () => ({
  NewsletterSubscriptionCard: () => <div data-testid="newsletter-subscription-card" />,
}));

const signedInUser = createSession({
  user: { id: "u-1", email: "hello@example.com", name: "Vlad" },
}).user;

const profile = createUserProfile({
  userId: "u-1",
  firstName: "Ada",
  lastName: "Lovelace",
  bio: "Math enjoyer",
  avatarUrl: "https://example.com/ada.png",
});

function mountGetProfile(options = {}) {
  return server.mount(contract.users.getUserProfile, {
    body: profile,
    status: 200,
    ...options,
  });
}

function mountCreateProfile(options = {}) {
  return server.mount(contract.users.createUserProfile, {
    body: {},
    status: 201,
    ...options,
  });
}

describe("<AccountSettings />", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows loading state while profile is being fetched", () => {
    mountGetProfile({ delay: 999_999 });
    render(<AccountSettings user={signedInUser} />);
    expect(screen.getByText(/settings.loading/i)).toBeInTheDocument();
  });

  it("shows error display when profile fetch fails", async () => {
    server.mount(contract.users.getUserProfile, {
      status: 404,
      body: { message: "Not found" },
    });
    render(<AccountSettings user={signedInUser} />);
    await waitFor(() => {
      expect(screen.getByTestId("error-display")).toHaveTextContent("settings.errorTitle");
    });
  });

  it("renders profile sections with empty defaults when there is no user", () => {
    render(<AccountSettings user={null} />);
    const card = screen.getByTestId("profile-information-card");
    expect(within(card).getByTestId("firstName")).toHaveTextContent("");
    expect(within(card).getByTestId("lastName")).toHaveTextContent("");
    expect(within(card).getByTestId("bio")).toHaveTextContent("");
  });

  it("renders existing profile data", async () => {
    mountGetProfile();
    render(<AccountSettings user={signedInUser} />);

    await waitFor(() => {
      expect(
        within(screen.getByTestId("profile-information-card")).getByTestId("firstName"),
      ).toHaveTextContent("Ada");
    });

    const card = screen.getByTestId("profile-information-card");
    expect(within(card).getByTestId("lastName")).toHaveTextContent("Lovelace");
    expect(within(card).getByTestId("bio")).toHaveTextContent("Math enjoyer");

    const pictureCard = screen.getByTestId("profile-picture-card");
    expect(within(pictureCard).getByTestId("avatarUrl")).toHaveTextContent(
      "https://example.com/ada.png",
    );
    expect(within(pictureCard).getByTestId("email")).toHaveTextContent("hello@example.com");
    expect(screen.getByTestId("newsletter-subscription-card")).toBeInTheDocument();
  });

  it("saves an inline name edit", async () => {
    mountGetProfile();
    const spy = mountCreateProfile();
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);

    await user.click(await screen.findByRole("button", { name: "save-name" }));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).toEqual({ firstName: "Grace", lastName: "Hopper" });
    await waitFor(() => expect(toast).toHaveBeenCalledWith({ description: "settings.saved" }));
  });

  it("saves an inline avatar URL edit", async () => {
    mountGetProfile();
    const spy = mountCreateProfile();
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);

    await user.click(await screen.findByRole("button", { name: "save-avatar" }));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).toEqual({ avatarUrl: "https://example.com/new-avatar.png" });
  });

  it("saves inline profile detail edits", async () => {
    mountGetProfile();
    const spy = mountCreateProfile();
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);

    await user.click(await screen.findByRole("button", { name: "save-bio" }));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).toEqual({ bio: "Updated bio" });
  });

  it.each(Object.entries(fieldEdits))("sends %s alone", async (field, value) => {
    mountGetProfile();
    const spy = mountCreateProfile();
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);

    await user.click(await screen.findByRole("button", { name: `save-${field}` }));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.body).toEqual({ [field]: value });
  });

  it("keeps a saved field and sends it no further", async () => {
    mountGetProfile();
    const spy = mountCreateProfile();
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);

    await user.click(await screen.findByRole("button", { name: "save-affiliation" }));
    await waitFor(() =>
      expect(screen.getByTestId("affiliation")).toHaveTextContent(fieldEdits.affiliation),
    );

    await user.click(screen.getByRole("button", { name: "save-bio" }));

    await waitFor(() => expect(spy.body).toEqual({ bio: "Updated bio" }));
  });

  it("toasts a failed save once, keeps the page as it was and rejects to the editor", async () => {
    mountGetProfile();
    mountCreateProfile({ status: 500, body: { message: "Profile save failed" } });
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);

    await user.click(await screen.findByRole("button", { name: "save-affiliation" }));

    await waitFor(() => expect(saveRejected).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith({
      description: "Profile save failed",
      variant: "destructive",
    });
    expect(screen.getByTestId("affiliation")).not.toHaveTextContent(fieldEdits.affiliation);
  });

  it.each([
    [false, "true"],
    [true, "false"],
  ])(
    "with activated %s, makes the name, Image URL and Profile Information read-only: %s",
    async (activated, readOnly) => {
      mountGetProfile({ body: { ...profile, activated } });
      render(<AccountSettings user={signedInUser} />);

      await waitFor(() =>
        expect(screen.getByTestId("profile-information-card")).toHaveAttribute(
          "data-readonly",
          readOnly,
        ),
      );
      expect(screen.getByTestId("profile-picture-card")).toHaveAttribute("data-readonly", readOnly);
    },
  );

  it("says the save failed in plain words when the request has no error body", async () => {
    mountGetProfile();
    server.use(http.post(`${API_URL}/api/v1/users/profile`, () => HttpResponse.error()));
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);

    await user.click(await screen.findByRole("button", { name: "save-affiliation" }));

    await waitFor(() => expect(saveRejected).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith({
      description: "settings.saveFailed",
      variant: "destructive",
    });
  });

  describe("Member of card", () => {
    const signIn = (user: typeof signedInUser | null) =>
      vi.mocked(useSession).mockReturnValue({
        data: user ? { user } : null,
        isPending: false,
      } as ReturnType<typeof useSession>);

    // The organizations query waits for a signed-in principal.
    beforeEach(() => {
      signIn(signedInUser);
    });

    afterEach(() => {
      signIn(null);
    });

    it.each([
      [false, true],
      [true, false],
    ])("with activated %s, disables the Member of switches: %s", async (activated, disabled) => {
      mountGetProfile({ body: { ...profile, activated } });
      server.mount(contract.organizations.listMyOrganizations, {
        body: [createMyOrganization({ name: "Cowpea Drought Consortium", visibility: "public" })],
      });
      render(<AccountSettings user={signedInUser} />);

      const memberSwitch = await screen.findByRole("switch");
      if (disabled) expect(memberSwitch).toBeDisabled();
      else expect(memberSwitch).toBeEnabled();
    });
  });

  describe("ORCID iD card", () => {
    const recordUrl = "https://orcid.org/0000-0002-1825-0097";
    const securityPath = "/en-US/platform/account/security";
    const profileWithOrcid = (orcidId: string | null) =>
      createUserProfileResponse({ firstName: "Ada", lastName: "Lovelace", orcidId });

    it("shows the iD from the profile as a link to the record", async () => {
      mountGetProfile({ body: profileWithOrcid("0000-0002-1825-0097") });
      const { container } = render(<AccountSettings user={signedInUser} />);
      const page = within(container);

      expect(await page.findByRole("link", { name: new RegExp(recordUrl) })).toHaveAttribute(
        "href",
        recordUrl,
      );
      expect(
        page.getByRole("link", { name: "settings.OrcidIdCard.manageInSecurity" }),
      ).toHaveAttribute("href", securityPath);
    });

    it("offers Connect ORCID when the profile has no iD", async () => {
      mountGetProfile({ body: profileWithOrcid(null) });
      const { container } = render(<AccountSettings user={signedInUser} />);
      const page = within(container);

      expect(
        await page.findByRole("link", { name: "settings.OrcidIdCard.connect" }),
      ).toHaveAttribute("href", securityPath);
      expect(container.querySelector('a[href^="https://orcid.org"]')).not.toBeInTheDocument();
    });

    it("follows the profile query when the iD goes away", async () => {
      const queryClient = createTestQueryClient();
      mountGetProfile({ body: profileWithOrcid("0000-0002-1825-0097") });
      const { container } = render(<AccountSettings user={signedInUser} />, { queryClient });
      const page = within(container);
      expect(await page.findByRole("link", { name: new RegExp(recordUrl) })).toBeInTheDocument();

      mountGetProfile({ body: profileWithOrcid(null) });
      await queryClient.invalidateQueries();

      expect(
        await page.findByRole("link", { name: "settings.OrcidIdCard.connect" }),
      ).toBeInTheDocument();
      expect(container.querySelector('a[href^="https://orcid.org"]')).not.toBeInTheDocument();
    });
  });
});
