import {
  createMyOrganization,
  createOrcidImportPreview,
  createSession,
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
import { redirect } from "next/navigation";
import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";

import { contract } from "@repo/api/contract";
import type {
  CreateUserProfileBody,
  SetAffiliationFromRorBody,
} from "@repo/api/domains/user/user.schema";
import { useSession } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { AccountSettings } from "./account-settings";
import type { EditableProfile, ProfileFieldsUpdate } from "./profile-information-card";

const IMPORTED_AT = "2026-12-15T10:00:00.000Z";
// The day as the card formats it, in this machine's timezone, so the test holds in any zone.
const importedDay = (at: string) =>
  new Date(at).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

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
    onPickAffiliation,
    isPending,
    readOnly,
  }: {
    profile: EditableProfile;
    onSaveBio: (bio: string) => Promise<void>;
    onSaveFields: (fields: ProfileFieldsUpdate) => Promise<void>;
    onPickAffiliation: (pick: SetAffiliationFromRorBody) => Promise<void>;
    isPending?: boolean;
    readOnly?: boolean;
  }) => (
    <div
      data-testid="profile-information-card"
      data-readonly={String(!!readOnly)}
      data-pending={String(!!isPending)}
    >
      {/* Stands in for an open editor's draft, which lives in the card's own state. */}
      <input aria-label="draft" />
      <span data-testid="firstName">{profile.firstName}</span>
      <span data-testid="lastName">{profile.lastName}</span>
      <span data-testid="bio">{profile.bio ?? ""}</span>
      <span data-testid="affiliation">{profile.affiliation ?? ""}</span>
      <span data-testid="researchInterests">{profile.researchInterests.join("|")}</span>
      <button
        type="button"
        onClick={() =>
          onSaveFields({
            researchInterests: [...profile.researchInterests, "landraces"],
            expectedResearchInterests: profile.researchInterests,
          }).catch(saveRejected)
        }
      >
        add-interest
      </button>
      <button type="button" onClick={() => onSaveBio("Updated bio").catch(saveRejected)}>
        save-bio
      </button>
      <button type="button" onClick={() => onPickAffiliation(affiliationPick).catch(saveRejected)}>
        pick-affiliation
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

const affiliationPick: SetAffiliationFromRorBody = {
  rorId: "00cb23x68",
  shownName: "Kwame Nkrumah University",
  expectedAffiliation: "Typed by hand",
  expectedAffiliationRor: null,
};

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

const profile = createUserProfileResponse({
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

  it("sends a registered account with no profile to finish registration", async () => {
    mountGetProfile({
      status: 404,
      body: { defined: false, code: "NOT_FOUND", status: 404, message: "Not found" },
    });
    render(<AccountSettings user={signedInUser} />);
    await waitFor(() => expect(redirect).toHaveBeenCalledWith("/en-US/register"));
  });

  it("shows error display when profile fetch fails", async () => {
    mountGetProfile({ status: 503, body: { message: "Unavailable" } });
    render(<AccountSettings user={signedInUser} />);
    await waitFor(() => {
      expect(screen.getByTestId("error-display")).toHaveTextContent("settings.errorTitle");
    });
    expect(redirect).not.toHaveBeenCalled();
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

  it("sends a pick, and holds every editor of the card off while it runs", async () => {
    mountGetProfile();
    const pick = server.mount(contract.users.setAffiliationFromRor, { delay: "infinite" });
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);
    const card = await screen.findByTestId("profile-information-card");
    expect(card).toHaveAttribute("data-pending", "false");

    await user.click(within(card).getByRole("button", { name: "pick-affiliation" }));

    await waitFor(() => expect(pick.called).toBe(true));
    expect(pick.body).toEqual(affiliationPick);
    await waitFor(() => expect(card).toHaveAttribute("data-pending", "true"));
  });

  /** A profile the server keeps: each save is merged into it, and the next read returns it. */
  function mountStoredProfile(initial: typeof profile) {
    let stored = initial;
    const saves: unknown[] = [];
    server.use(
      http.get(`${API_URL}/api/v1/users/:id/profile`, () => HttpResponse.json(stored)),
      http.post(`${API_URL}/api/v1/users/profile`, async ({ request }) => {
        const { expectedResearchInterests, ...body } = (await request.json()) as Partial<
          typeof profile
        > & { expectedResearchInterests?: string[] };
        saves.push(expectedResearchInterests ? { ...body, expectedResearchInterests } : body);
        if (
          expectedResearchInterests &&
          JSON.stringify(expectedResearchInterests) !== JSON.stringify(stored.researchInterests)
        ) {
          return HttpResponse.json(
            {
              defined: false,
              code: "CONFLICT",
              status: 409,
              message: "The list was changed since this edit started, so the change was not saved",
              data: { code: "CONFLICT" },
            },
            { status: 409 },
          );
        }
        stored = { ...stored, ...body };
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    return {
      saves,
      changeElsewhere: (change: Partial<typeof profile>) => {
        stored = { ...stored, ...change };
      },
    };
  }

  it("keeps a saved field and sends it no further", async () => {
    const stored = mountStoredProfile(profile);
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);

    await user.click(await screen.findByRole("button", { name: "save-affiliation" }));
    await waitFor(() =>
      expect(screen.getByTestId("affiliation")).toHaveTextContent(fieldEdits.affiliation),
    );

    await user.click(screen.getByRole("button", { name: "save-bio" }));

    await waitFor(() => expect(stored.saves.at(-1)).toEqual({ bio: "Updated bio" }));
  });

  it("shows a list changed elsewhere once the profile refetches, and builds the next save on it", async () => {
    const queryClient = createTestQueryClient();
    const stored = mountStoredProfile({ ...profile, researchInterests: ["cowpea"] });
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />, { queryClient });
    expect(await screen.findByTestId("researchInterests")).toHaveTextContent("cowpea");

    stored.changeElsewhere({ researchInterests: ["cowpea", "drought tolerance"] });
    await queryClient.invalidateQueries();

    await waitFor(() =>
      expect(screen.getByTestId("researchInterests")).toHaveTextContent("cowpea|drought tolerance"),
    );
    await user.click(screen.getByRole("button", { name: "add-interest" }));
    await waitFor(() =>
      expect(stored.saves).toEqual([
        {
          researchInterests: ["cowpea", "drought tolerance", "landraces"],
          expectedResearchInterests: ["cowpea", "drought tolerance"],
        },
      ]),
    );
  });

  it("says a list changed elsewhere was not saved, and shows the stored list", async () => {
    const stored = mountStoredProfile({ ...profile, researchInterests: ["cowpea"] });
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />);
    expect(await screen.findByTestId("researchInterests")).toHaveTextContent("cowpea");

    stored.changeElsewhere({ researchInterests: ["cowpea", "drought tolerance"] });
    await user.click(screen.getByRole("button", { name: "add-interest" }));

    await waitFor(() => expect(saveRejected).toHaveBeenCalledTimes(1));
    expect(stored.saves).toEqual([
      { researchInterests: ["cowpea", "landraces"], expectedResearchInterests: ["cowpea"] },
    ]);
    expect(toast).toHaveBeenCalledWith({
      description: "settings.saveConflict",
      variant: "destructive",
    });
    expect(screen.getByTestId("researchInterests")).toHaveTextContent("cowpea|drought tolerance");
  });

  it("passes the profile's own image URL down, not the sign-in image", async () => {
    mountGetProfile({ body: { ...profile, avatarUrl: null } });
    const user = { ...signedInUser, image: "https://provider.example.org/vlad.png" };
    render(<AccountSettings user={user} />);

    expect(await screen.findByTestId("avatarUrl")).toHaveTextContent("");
    expect(screen.queryByText("https://provider.example.org/vlad.png")).not.toBeInTheDocument();
  });

  it("drops an open editor's draft when the account turns read-only, not on an ordinary refetch", async () => {
    const queryClient = createTestQueryClient();
    const stored = mountStoredProfile({ ...profile, activated: true });
    const user = userEvent.setup();
    render(<AccountSettings user={signedInUser} />, { queryClient });
    await user.type(await screen.findByRole("textbox", { name: "draft" }), "typed");

    stored.changeElsewhere({ bio: "Changed elsewhere" });
    await queryClient.invalidateQueries();
    await waitFor(() => expect(screen.getByTestId("bio")).toHaveTextContent("Changed elsewhere"));
    expect(screen.getByRole("textbox", { name: "draft" })).toHaveValue("typed");

    stored.changeElsewhere({ activated: false });
    await queryClient.invalidateQueries();
    await waitFor(() =>
      expect(screen.getByTestId("profile-information-card")).toHaveAttribute(
        "data-readonly",
        "true",
      ),
    );
    expect(screen.getByRole("textbox", { name: "draft" })).toHaveValue("");
  });

  it("makes the cards read-only when a refetch reports the account deactivated", async () => {
    const queryClient = createTestQueryClient();
    const stored = mountStoredProfile({ ...profile, activated: true });
    render(<AccountSettings user={signedInUser} />, { queryClient });
    await waitFor(() =>
      expect(screen.getByTestId("profile-information-card")).toHaveAttribute(
        "data-readonly",
        "false",
      ),
    );

    stored.changeElsewhere({ activated: false });
    await queryClient.invalidateQueries();

    await waitFor(() =>
      expect(screen.getByTestId("profile-information-card")).toHaveAttribute(
        "data-readonly",
        "true",
      ),
    );
    expect(screen.getByTestId("profile-picture-card")).toHaveAttribute("data-readonly", "true");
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

    it("shows the last import date the profile carries, and the new one after an import", async () => {
      const user = userEvent.setup();
      mountGetProfile({ body: profileWithOrcid("0000-0002-1825-0097") });
      server.mount(contract.users.getOrcidImport, { body: createOrcidImportPreview() });
      const imported = server.mount(contract.users.importFromOrcid, {
        body: { importedAt: "2026-12-15T10:00:00.000Z", fields: ["bio"] },
      });
      const { container } = render(<AccountSettings user={signedInUser} />);
      const page = within(container);
      expect(await page.findByText("settings.OrcidIdCard.importHelp")).toBeInTheDocument();

      mountGetProfile({
        body: {
          ...profileWithOrcid("0000-0002-1825-0097"),
          orcidImportedAt: IMPORTED_AT,
        },
      });
      await user.click(page.getByRole("button", { name: "settings.OrcidIdCard.importButton" }));
      const dialog = await screen.findByRole("dialog");
      await user.click(
        await within(dialog).findByRole("button", { name: /settings\.OrcidImport\.importFields/ }),
      );

      expect(
        await page.findByText(`settings.OrcidIdCard.lastImported:${importedDay(IMPORTED_AT)}`),
      ).toBeInTheDocument();
      expect(imported.callCount).toBe(1);
    });

    it.each([
      [
        "a pick",
        "pick-affiliation",
        () => server.mount(contract.users.setAffiliationFromRor, { delay: "infinite" }),
      ],
      ["a save", "save-bio", () => mountCreateProfile({ delay: "infinite" })],
    ])("turns Import off while %s runs", async (_, button, hold) => {
      mountGetProfile({ body: profileWithOrcid("0000-0002-1825-0097") });
      const held = hold();
      const user = userEvent.setup();
      const { container } = render(<AccountSettings user={signedInUser} />);
      const page = within(container);
      const importButton = await page.findByRole("button", {
        name: "settings.OrcidIdCard.importButton",
      });
      expect(importButton).toBeEnabled();

      await user.click(page.getByRole("button", { name: button }));

      await waitFor(() => expect(held.called).toBe(true));
      await waitFor(() => expect(importButton).toBeDisabled());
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
