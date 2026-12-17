import { createOrganizationProfile, createRorOrganization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { useRouter } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { OrganizationProfile } from "@repo/api/domains/organization/organization.schema";
import { authClient, useSession } from "@repo/auth/client";

import { OrganizationSettingsSurface } from "./organization-settings-surface";

function mockSession(user: { id: string } | null) {
  vi.mocked(useSession).mockReturnValue({
    data: user ? { user } : null,
    isPending: false,
  } as ReturnType<typeof useSession>);
}

function mountProfile(overrides: Partial<OrganizationProfile> = {}) {
  return server.mount(contract.organizations.getOrganization, {
    body: createOrganizationProfile({ id: "org-1", name: "Greenhouse Lab", ...overrides }),
  });
}

const update = () => vi.mocked(authClient.organization.update);

describe("<OrganizationSettingsSurface />", () => {
  afterEach(() => {
    mockSession(null);
    update().mockResolvedValue({ data: null, error: null });
  });

  it("renders the settings for an owner", async () => {
    mockSession({ id: "user-1" });
    mountProfile({ role: "owner" });
    // The showcase feeds the danger zone's block reason.
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });

    render(<OrganizationSettingsSurface organizationId="org-1" />);

    expect(await screen.findByLabelText("organizations.fields.name")).toHaveValue("Greenhouse Lab");
    // Visibility is two radio cards, not a switch: each state needs a sentence.
    expect(
      screen.getByRole("radio", { name: /organizations.visibility.privateLabel/u }),
    ).toBeChecked();
    expect(
      screen.getByRole("radio", { name: /organizations.visibility.publicLabel/u }),
    ).not.toBeChecked();
    // Nothing is dirty yet, so there is nothing to save.
    expect(screen.queryByRole("button", { name: "common.save" })).toBeNull();
  });

  it.each(["admin", "member"] as const)(
    "renders nothing for an %s and sends them away",
    async (role) => {
      mockSession({ id: "user-1" });
      mountProfile({ role });

      const { container, router } = render(<OrganizationSettingsSurface organizationId="org-1" />);

      // Better Auth's default admin role carries `organization:update`; openJII
      // strips it, so settings are owner-only here and the route refuses too.
      await waitFor(() => {
        expect(vi.mocked(router.replace)).toHaveBeenCalledWith(
          "/en-US/platform/organizations/org-1",
        );
      });
      expect(container.querySelector("input")).toBeNull();
    },
  );

  it("renders nothing while the profile is still unresolved", () => {
    mockSession({ id: "user-1" });
    server.mount(contract.organizations.getOrganization, { delay: "infinite" });

    const { container } = render(<OrganizationSettingsSurface organizationId="org-1" />);

    // Unresolved is not "not an owner": nothing is claimed either way yet.
    expect(container).toBeEmptyDOMElement();
    expect(vi.mocked(useRouter)().replace).not.toHaveBeenCalled();
  });

  it("clears an emptied profile field to null rather than to an empty string", async () => {
    const user = userEvent.setup();
    mockSession({ id: "user-1" });
    mountProfile({ role: "owner", location: "Wageningen", type: "university" });
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });

    render(<OrganizationSettingsSurface organizationId="org-1" />);

    await user.clear(await screen.findByLabelText("organizations.fields.location"));
    await user.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      expect(update()).toHaveBeenCalled();
    });
    expect(update().mock.calls[0]?.[0]).toMatchObject({
      organizationId: "org-1",
      data: { location: null },
    });
  });

  it("sends only the visibility change when the other card is chosen", async () => {
    const user = userEvent.setup();
    mockSession({ id: "user-1" });
    mountProfile({ role: "owner", visibility: "private" });
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });

    render(<OrganizationSettingsSurface organizationId="org-1" />);

    await user.click(
      await screen.findByRole("radio", { name: /organizations.visibility.publicLabel/u }),
    );

    await waitFor(() => {
      // `visibility` only reaches the database because it is registered as an
      // organization additional field; the plugin drops unknown keys silently.
      expect(update()).toHaveBeenCalledWith({
        organizationId: "org-1",
        data: { visibility: "public" },
      });
    });
  });

  it("refuses to save a slug in the reserved personal namespace", async () => {
    const user = userEvent.setup();
    mockSession({ id: "user-1" });
    mountProfile({ role: "owner" });
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });

    render(<OrganizationSettingsSurface organizationId="org-1" />);

    const slug = await screen.findByLabelText("organizations.fields.slug");
    await user.clear(slug);
    await user.type(slug, "personal-lab");

    expect(screen.getByText("organizations.errors.slug.reserved")).toBeVisible();
    expect(screen.getByRole("button", { name: "common.save" })).toBeDisabled();
    expect(update()).not.toHaveBeenCalled();
  });
});

/**
 * The website field is strict, matching the transfer-request form's URL field and the
 * create form exactly: a full `http(s)://…` URL or nothing, stored as typed.
 */
describe("<OrganizationSettingsSurface /> website submission", () => {
  afterEach(() => {
    mockSession(null);
    update().mockResolvedValue({ data: null, error: null });
  });

  it("refuses a bare host, with the error rendered and nothing sent", async () => {
    const user = userEvent.setup();
    mockSession({ id: "user-1" });
    mountProfile({ role: "owner", website: null });
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });

    render(<OrganizationSettingsSurface organizationId="org-1" />);

    await user.type(await screen.findByLabelText("organizations.fields.website"), "openjii.org");

    expect(screen.getByText("organizations.errors.website")).toBeVisible();
    expect(screen.getByRole("button", { name: "common.save" })).toBeDisabled();
    expect(update()).not.toHaveBeenCalled();
  });

  it("submits a full URL exactly as typed", async () => {
    const user = userEvent.setup();
    mockSession({ id: "user-1" });
    mountProfile({ role: "owner", website: null });
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });

    render(<OrganizationSettingsSurface organizationId="org-1" />);

    await user.type(
      await screen.findByLabelText("organizations.fields.website"),
      "https://openjii.org/about",
    );
    await user.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      expect(update()).toHaveBeenCalled();
    });
    // Stored verbatim: no trailing slash added, no scheme rewritten.
    expect(update().mock.calls[0]?.[0]).toMatchObject({
      data: { website: "https://openjii.org/about" },
    });
  });
});

describe("<OrganizationSettingsSurface /> after a ROR fill", () => {
  afterEach(() => {
    mockSession(null);
    update().mockResolvedValue({ data: null, error: null });
  });

  const SAVED = {
    role: "owner" as const,
    rorId: null,
    type: "university" as const,
    location: "Bennekom, Netherlands",
    website: "https://www.wur.nl/",
    description: "We study leaves",
  };
  const FILLED_LOCATION = "Wageningen, The Netherlands";

  /** Renders the settings, then links to ROR with only Location ticked. */
  async function renderAndFillLocation(user: ReturnType<typeof userEvent.setup>) {
    mockSession({ id: "user-1" });
    mountProfile(SAVED);
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });
    server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [createRorOrganization()] },
    });
    server.mount(contract.organizations.getRorOrganization, { body: createRorOrganization() });
    const link = server.mount(contract.organizations.linkOrganizationRor, {
      body: createOrganizationProfile({
        id: "org-1",
        name: "Greenhouse Lab",
        ...SAVED,
        rorId: "04qw24q55",
        location: FILLED_LOCATION,
      }),
    });

    const { container } = render(<OrganizationSettingsSurface organizationId="org-1" />);
    const form = within(container);
    await form.findByLabelText("organizations.fields.location");

    await user.type(form.getByRole("textbox", { name: "organizations.ror.searchLabel" }), "wagen");
    // The results are in a dropdown rendered outside the form's container.
    await user.click(await screen.findByRole("button", { name: /Wageningen University/u }));
    const dialog = within(
      screen.getByRole("dialog", { name: /organizations\.ror\.dialog\.title/u }),
    );
    await user.click(
      await dialog.findByRole(
        "checkbox",
        { name: "organizations.ror.dialog.fillField:organizations.fields.location" },
        { timeout: 2000 },
      ),
    );
    await user.click(
      dialog.getByRole("button", { name: "organizations.ror.dialog.linkAndFill:1" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(link.body).toEqual({
      rorId: "04qw24q55",
      fill: ["location"],
      shown: createRorOrganization().fill,
    });
    return form;
  }

  it("puts focus on the record's address once the link lands", async () => {
    const user = userEvent.setup();

    const form = await renderAndFillLocation(user);

    const address = await form.findByRole("link", { name: /ror\.org\/04qw24q55/u });
    await waitFor(() => expect(document.activeElement).toBe(address), { timeout: 2000 });
  });

  it("puts focus on the search box once Remove link has removed the link", async () => {
    const user = userEvent.setup();
    mockSession({ id: "user-1" });
    mountProfile({ ...SAVED, rorId: "04qw24q55" });
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });
    server.mount(contract.organizations.getRorOrganization, { body: createRorOrganization() });
    server.mount(contract.organizations.unlinkOrganizationRor, {
      status: 200,
      body: createOrganizationProfile({ id: "org-1", name: "Greenhouse Lab", ...SAVED }),
    });

    const { container } = render(<OrganizationSettingsSurface organizationId="org-1" />);
    const form = within(container);
    (await form.findByRole("button", { name: "organizations.ror.removeLink" })).focus();
    await user.keyboard("{Enter}");

    const search = await form.findByRole("textbox", { name: "organizations.ror.searchLabel" });
    await waitFor(() => expect(document.activeElement).toBe(search), { timeout: 2000 });
  });

  it("shows the filled location and reads as saved", async () => {
    const user = userEvent.setup();

    const form = await renderAndFillLocation(user);

    expect(form.getByLabelText("organizations.fields.location")).toHaveValue(FILLED_LOCATION);
    expect(form.queryByText("organizations.settings.unsaved")).toBeNull();
  });

  it("does not write the old location back on Save", async () => {
    const user = userEvent.setup();

    const form = await renderAndFillLocation(user);
    await user.type(form.getByLabelText("organizations.fields.name"), " II");
    await user.click(form.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(update()).toHaveBeenCalled());
    expect(update().mock.calls[0]?.[0]).toMatchObject({
      data: { name: "Greenhouse Lab II", location: FILLED_LOCATION },
    });
  });
});

describe("<OrganizationSettingsSurface /> while a Save is in flight", () => {
  afterEach(() => {
    mockSession(null);
    update().mockResolvedValue({ data: null, error: null });
  });

  /** Renders the settings and sends a Save that answers only when released. */
  async function renderWithHeldSave(saved: Partial<OrganizationProfile>) {
    const user = userEvent.setup();
    mockSession({ id: "user-1" });
    // The profile read answers what the server holds, so the form is clean once the Save lands.
    let current = createOrganizationProfile({
      id: "org-1",
      name: "Greenhouse Lab",
      role: "owner",
      ...saved,
    });
    server.mount(contract.organizations.getOrganization, { body: () => current });
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });
    server.mount(contract.organizations.getRorOrganization, { body: createRorOrganization() });
    let release = () => undefined as void;
    update().mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => {
          current = { ...current, name: "Greenhouse Lab II" };
          resolve({ data: null, error: null });
        };
      }) as ReturnType<typeof authClient.organization.update>,
    );

    const { container } = render(<OrganizationSettingsSurface organizationId="org-1" />);
    const form = within(container);
    await user.type(await form.findByLabelText("organizations.fields.name"), " II");
    await user.click(form.getByRole("button", { name: "common.save" }));
    await waitFor(() => expect(update()).toHaveBeenCalled());
    return { user, form, release };
  }

  it("holds back the ROR search until the Save settles", async () => {
    const search = server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [createRorOrganization()] },
    });
    const link = server.mount(contract.organizations.linkOrganizationRor, {
      body: createOrganizationProfile({ id: "org-1", rorId: "04qw24q55" }),
    });

    const { user, form, release } = await renderWithHeldSave({ rorId: null });
    const box = form.getByRole("textbox", { name: "organizations.ror.searchLabel" });

    expect(box).toBeDisabled();
    // Unsaved until the Save lands, but the reason shown is the Save, not the edit.
    expect(form.queryByText("organizations.ror.saveFirst")).toBeNull();
    await user.type(box, "wagen");
    expect(box).toHaveValue("");
    expect(search.called).toBe(false);
    expect(link.called).toBe(false);

    release();

    await waitFor(() => expect(box).toBeEnabled(), { timeout: 2000 });
    await user.type(box, "wagen");
    expect(
      await screen.findByRole("button", { name: /Wageningen University/u }, { timeout: 2000 }),
    ).toBeEnabled();
  });

  it("holds back Remove link until the Save settles", async () => {
    const unlink = server.mount(contract.organizations.unlinkOrganizationRor, {
      status: 200,
      body: createOrganizationProfile({ id: "org-1", rorId: null }),
    });

    const { user, form, release } = await renderWithHeldSave({ rorId: "04qw24q55" });
    const remove = form.getByRole("button", { name: "organizations.ror.removeLink" });

    expect(remove).toBeDisabled();
    await user.click(remove);
    expect(unlink.called).toBe(false);

    release();

    await waitFor(() => expect(remove).toBeEnabled(), { timeout: 2000 });
  });
});

describe("<OrganizationSettingsSurface /> with unsaved changes to the profile", () => {
  afterEach(() => {
    mockSession(null);
    update().mockResolvedValue({ data: null, error: null });
  });

  const SAVED = {
    role: "owner" as const,
    rorId: null,
    slug: "greenhouse-lab",
    location: "Bennekom, Netherlands",
    website: "https://lab.example.org/",
    description: "We study leaves",
  };

  /** Renders the settings, with the profile read answering what the server holds. */
  async function renderSettings(saved: Partial<OrganizationProfile> = {}) {
    const user = userEvent.setup();
    mockSession({ id: "user-1" });
    const held = {
      current: createOrganizationProfile({
        id: "org-1",
        name: "Greenhouse Lab",
        ...SAVED,
        ...saved,
      }),
    };
    server.mount(contract.organizations.getOrganization, { body: () => held.current });
    server.mount(contract.organizations.listOrganizationResources, { body: { resources: [] } });
    server.mount(contract.organizations.getRorOrganization, { body: createRorOrganization() });
    const search = server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [createRorOrganization()] },
    });
    const { container } = render(<OrganizationSettingsSurface organizationId="org-1" />);
    const form = within(container);
    await form.findByLabelText("organizations.fields.name");
    return { user, form, search, held };
  }

  const searchBox = () => screen.getByRole("textbox", { name: "organizations.ror.searchLabel" });

  it.each(["name", "slug", "description", "website", "location"])(
    "holds back the search while %s has an unsaved edit, and says why",
    async (field) => {
      const { user, form, search } = await renderSettings();

      await user.type(form.getByLabelText(`organizations.fields.${field}`), "x");

      expect(searchBox()).toBeDisabled();
      expect(form.getByText("organizations.ror.saveFirst")).toBeVisible();
      await user.type(searchBox(), "wagen");
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(search.called).toBe(false);
    },
  );

  it("offers the search again once the edit is discarded", async () => {
    const { user, form } = await renderSettings();
    await user.type(form.getByLabelText("organizations.fields.description"), " and roots");

    await user.click(form.getByRole("button", { name: "common.discard" }));

    expect(searchBox()).toBeEnabled();
    expect(form.queryByText("organizations.ror.saveFirst")).toBeNull();
    await user.type(searchBox(), "wagen");
    expect(
      await screen.findByRole("button", { name: /Wageningen University/u }, { timeout: 2000 }),
    ).toBeEnabled();
  });

  it("offers the search again once the Save has landed", async () => {
    const { user, form, held } = await renderSettings();
    await user.type(form.getByLabelText("organizations.fields.description"), " and roots");
    // What the server holds once the Save lands; the form re-reads it after the Save.
    held.current = { ...held.current, description: "We study leaves and roots" };

    await user.click(form.getByRole("button", { name: "common.save" }));

    await waitFor(() => expect(searchBox()).toBeEnabled(), { timeout: 2000 });
    expect(form.queryByText("organizations.ror.saveFirst")).toBeNull();
  });

  it("lets Remove link run with an unsaved edit, and leaves the edit in the form", async () => {
    const unlink = server.mount(contract.organizations.unlinkOrganizationRor, {
      status: 200,
      body: createOrganizationProfile({ id: "org-1", name: "Greenhouse Lab", ...SAVED }),
    });
    const { user, form } = await renderSettings({ rorId: "04qw24q55" });
    await user.type(form.getByLabelText("organizations.fields.description"), " and roots");
    const remove = form.getByRole("button", { name: "organizations.ror.removeLink" });

    expect(remove).toBeEnabled();
    expect(form.queryByText("organizations.ror.saveFirst")).toBeNull();
    await user.click(remove);

    await waitFor(() => expect(unlink.called).toBe(true));
    expect(form.getByLabelText("organizations.fields.description")).toHaveValue(
      "We study leaves and roots",
    );
    expect(form.getByText("organizations.settings.unsaved")).toBeInTheDocument();
  });

  it("puts focus on the line saying why once Remove link lands with an unsaved edit", async () => {
    server.mount(contract.organizations.unlinkOrganizationRor, {
      status: 200,
      body: createOrganizationProfile({ id: "org-1", name: "Greenhouse Lab", ...SAVED }),
    });
    const { user, form } = await renderSettings({ rorId: "04qw24q55" });
    await user.type(form.getByLabelText("organizations.fields.description"), " and roots");

    await user.click(form.getByRole("button", { name: "organizations.ror.removeLink" }));

    const line = await form.findByText("organizations.ror.saveFirst", {}, { timeout: 2000 });
    expect(searchBox()).toBeDisabled();
    await waitFor(() => expect(document.activeElement).toBe(line), { timeout: 2000 });
  });
});
