import { createOrganizationProfile, createRorOrganization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { OrganizationProfile } from "@repo/api/domains/organization/organization.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { OrganizationRorCard } from "./organization-ror-card";

const UNREACHABLE = {
  status: 503,
  body: {
    defined: false,
    code: "SERVICE_UNAVAILABLE",
    status: 503,
    message: "ROR could not be reached",
    data: { code: "ROR_UNAVAILABLE" },
  },
};

// Shorter than the suite's own limit, so a miss names what the dropdown held instead of timing out.
const FIND = { timeout: 2000 };

const MARINE = createRorOrganization({
  rorId: "013dzwk66",
  name: "Wageningen Marine Research",
  location: "IJmuiden, The Netherlands",
});

function renderCard(overrides: Partial<OrganizationProfile> = {}) {
  const organization = createOrganizationProfile({ id: "org-1", rorId: null, ...overrides });
  const { container } = render(
    <OrganizationRorCard
      organization={organization}
      onLinked={vi.fn()}
      disabled={false}
      hasUnsavedChanges={false}
    />,
  );
  return { card: within(container), container };
}

const searchBox = (card: ReturnType<typeof renderCard>["card"]) =>
  card.getByRole("textbox", { name: "organizations.ror.searchLabel" });

/** The fill dialog, named by its title; the dropdown is an unnamed popover. */
const fillDialog = () =>
  screen.queryByRole("dialog", { name: /organizations\.ror\.dialog\.title/u });

/** The dropdown, rendered in a portal outside the card. */
const dropdown = () => screen.getByRole("dialog", { name: "" });

describe("<OrganizationRorCard />", () => {
  it("offers a search while the organization is not linked", () => {
    const { card } = renderCard();

    expect(card.getByText("organizations.ror.title")).toBeInTheDocument();
    expect(card.getByText("organizations.ror.description")).toBeInTheDocument();
    expect(searchBox(card)).toHaveValue("");
    expect(card.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the dropdown on typing and asks for two characters", async () => {
    const user = userEvent.setup();
    const spy = server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [] },
    });
    const { card } = renderCard();

    await user.type(searchBox(card), "w");

    expect(within(dropdown()).getByText("common.searchMinCharacters")).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(spy.called).toBe(false);
  });

  it("says it is loading inside the dropdown while ROR answers", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.searchRorOrganizations, { delay: "infinite" });
    const { card } = renderCard();

    await user.type(searchBox(card), "wagen");

    expect(await within(dropdown()).findByText("common.loading", {}, FIND)).toBeVisible();
  });

  it("lists what ROR finds in the dropdown, each row with its name and place", async () => {
    const user = userEvent.setup();
    const spy = server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [createRorOrganization(), MARINE] },
    });
    const { card, container } = renderCard();

    await user.type(searchBox(card), "wagen");

    const first = await within(dropdown()).findByRole(
      "button",
      {
        name: /Wageningen University & Research/u,
      },
      FIND,
    );
    const second = within(dropdown()).getByRole("button", { name: /Wageningen Marine Research/u });
    expect(spy.calls.at(-1)?.query).toEqual({ query: "wagen" });
    expect(first).toHaveTextContent("Wageningen, The Netherlands");
    expect(second).toHaveTextContent("IJmuiden, The Netherlands");
    // The results float over the page; the card itself holds only the box.
    expect(container).not.toContainElement(first);
    expect(card.queryByText("Wageningen University & Research")).toBeNull();
  });

  it("lists a record ROR gives no place for under its name alone", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [{ ...MARINE, location: null }] },
    });
    const { card } = renderCard();

    await user.type(searchBox(card), "wagen");

    const row = await within(dropdown()).findByRole(
      "button",
      { name: /Wageningen Marine Research/u },
      FIND,
    );
    expect(row).toHaveTextContent(/^Wageningen Marine Research$/u);
  });

  it("opens the fill dialog for the row picked and closes the dropdown", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [MARINE] },
    });
    server.mount(contract.organizations.getRorOrganization, { body: MARINE });
    const { card } = renderCard();

    await user.type(searchBox(card), "marine");
    await user.click(
      await within(dropdown()).findByRole("button", { name: /Wageningen Marine Research/u }, FIND),
    );

    const dialog = screen.getByRole("dialog", { name: /organizations\.ror\.dialog\.title/u });
    expect(
      within(dialog).getByRole("heading", {
        name: "organizations.ror.dialog.title:Wageningen Marine Research",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toEqual([dialog]);
  });

  it("says nothing matches inside the dropdown when ROR finds nothing", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.searchRorOrganizations, { body: { organizations: [] } });
    const { card, container } = renderCard();

    await user.type(searchBox(card), "photosynthesis lab wageningen");

    const line = await within(dropdown()).findByText("organizations.ror.noMatch", {}, FIND);
    expect(container).not.toContainElement(line);
  });

  it("says ROR cannot be reached inside the dropdown, keeps the box, and Try again asks again", async () => {
    const user = userEvent.setup();
    const unreachable = server.mount(contract.organizations.searchRorOrganizations, UNREACHABLE);
    const { card } = renderCard();

    await user.type(searchBox(card), "wagen");

    expect(
      await within(dropdown()).findByText("organizations.ror.unreachable", {}, FIND),
    ).toBeVisible();
    expect(within(dropdown()).queryByText("common.searchFailed")).toBeNull();
    expect(searchBox(card)).toBeEnabled();
    expect(card.queryByRole("alert")).toBeNull();
    const asked = unreachable.callCount;

    const recovered = server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [createRorOrganization()] },
    });
    await user.click(within(dropdown()).getByRole("button", { name: "errors.tryAgain" }));

    expect(
      await within(dropdown()).findByRole(
        "button",
        { name: /Wageningen University & Research/u },
        FIND,
      ),
    ).toBeInTheDocument();
    expect(recovered.callCount).toBe(1);
    expect(unreachable.callCount).toBe(asked);
    // Typing and Try again are ordinary searches; only a refused affiliation pick asks afresh.
    for (const call of [...unreachable.calls, ...recovered.calls]) {
      expect(call.query).not.toHaveProperty("fresh");
    }
  });

  it("shows the stock failed line for a refusal other than ROR being down", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.searchRorOrganizations, { status: 429 });
    const { card } = renderCard();

    await user.type(searchBox(card), "wagen");

    expect(await within(dropdown()).findByText("common.searchFailed", {}, FIND)).toBeVisible();
    expect(within(dropdown()).queryByText("organizations.ror.unreachable")).toBeNull();
    expect(searchBox(card)).toBeEnabled();
  });

  it("shows the linked record's name, place and address, and no search", async () => {
    server.mount(contract.organizations.getRorOrganization, { body: createRorOrganization() });
    const { card } = renderCard({ rorId: "04qw24q55" });

    expect(await card.findByText("Wageningen University & Research")).toBeInTheDocument();
    expect(card.getByText("Wageningen, The Netherlands")).toBeInTheDocument();
    const address = card.getByRole("link", { name: /https:\/\/ror\.org\/04qw24q55/u });
    expect(address).toHaveAttribute("href", "https://ror.org/04qw24q55");
    expect(address).toHaveAttribute("target", "_blank");
    expect(address).toHaveAttribute("rel", "noopener noreferrer");
    expect(card.queryByRole("textbox")).toBeNull();
  });

  it("keeps the address when ROR cannot be reached for the linked record", async () => {
    server.mount(contract.organizations.getRorOrganization, UNREACHABLE);
    const { card } = renderCard({ rorId: "04qw24q55" });

    expect(await card.findByText("organizations.ror.nameUnavailable")).toBeInTheDocument();
    expect(card.getByRole("link", { name: /https:\/\/ror\.org\/04qw24q55/u })).toHaveAttribute(
      "href",
      "https://ror.org/04qw24q55",
    );
  });

  it("removes the link at once, with no confirmation", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.getRorOrganization, { body: createRorOrganization() });
    const spy = server.mount(contract.organizations.unlinkOrganizationRor, {
      status: 200,
      body: createOrganizationProfile({ id: "org-1", rorId: null }),
    });
    const { card } = renderCard({ rorId: "04qw24q55" });

    await user.click(card.getByRole("button", { name: "organizations.ror.removeLink" }));

    await waitFor(() => expect(spy.called).toBe(true));
    expect(spy.params.id).toBe("org-1");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith({ description: "organizations.ror.unlinked" }),
    );
  });

  describe("focus after the dialog", () => {
    /** Opens the dialog for Marine Research by keyboard, as a person without a mouse would. */
    async function openDialog(user: ReturnType<typeof userEvent.setup>) {
      server.mount(contract.organizations.searchRorOrganizations, {
        body: { organizations: [MARINE] },
      });
      server.mount(contract.organizations.getRorOrganization, { body: MARINE });
      const { card } = renderCard();
      await user.type(searchBox(card), "marine");
      (
        await within(dropdown()).findByRole("button", { name: /Wageningen Marine Research/u }, FIND)
      ).focus();
      await user.keyboard("{Enter}");
      const dialog = await screen.findByRole("dialog", {
        name: /organizations\.ror\.dialog\.title/u,
      });
      return { card, dialog };
    }

    it.each([
      [
        "Cancel",
        (dialog: HTMLElement, user: ReturnType<typeof userEvent.setup>) =>
          user.click(within(dialog).getByRole("button", { name: "common.cancel" })),
      ],
      [
        "Escape",
        (_: HTMLElement, user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}"),
      ],
      [
        "the close button",
        (dialog: HTMLElement, user: ReturnType<typeof userEvent.setup>) =>
          user.click(within(dialog).getByRole("button", { name: "Close" })),
      ],
    ])("returns to the search box after %s", async (_, close) => {
      const user = userEvent.setup();
      const { card, dialog } = await openDialog(user);

      await close(dialog, user);

      await waitFor(() => expect(fillDialog()).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(searchBox(card)), {
        timeout: 2000,
      });
    });

    it("keeps focus inside the dialog when the link fails", async () => {
      const user = userEvent.setup();
      server.mount(contract.organizations.linkOrganizationRor, { status: 500 });
      const { dialog } = await openDialog(user);

      await user.click(
        await within(dialog).findByRole(
          "button",
          { name: "organizations.ror.dialog.linkOnly" },
          FIND,
        ),
      );

      await waitFor(() =>
        expect(vi.mocked(toast)).toHaveBeenCalledWith({
          description: "organizations.ror.linkFailed",
          variant: "destructive",
        }),
      );
      expect(fillDialog()).toContainElement(document.activeElement as HTMLElement);
    });
  });
});

describe("<OrganizationRorCard /> while the profile saves", () => {
  function renderSwitchable() {
    const organization = createOrganizationProfile({ id: "org-1", rorId: null });
    const view = render(
      <OrganizationRorCard
        organization={organization}
        onLinked={vi.fn()}
        disabled={false}
        hasUnsavedChanges={false}
      />,
    );
    return {
      card: within(view.container),
      setDisabled: (disabled: boolean) =>
        view.rerender(
          <OrganizationRorCard
            organization={organization}
            onLinked={vi.fn()}
            disabled={disabled}
            hasUnsavedChanges={false}
          />,
        ),
    };
  }

  it("lets no result be picked from a dropdown already open", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [MARINE] },
    });
    const { card, setDisabled } = renderSwitchable();
    await user.type(searchBox(card), "marine");
    const row = await within(dropdown()).findByRole(
      "button",
      { name: /Wageningen Marine Research/u },
      FIND,
    );

    setDisabled(true);

    expect(searchBox(card)).toBeDisabled();
    expect(row).toBeDisabled();
    await user.click(row);
    expect(fillDialog()).toBeNull();
  });

  it("keeps an open fill dialog open with its link buttons disabled, until the save ends", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [MARINE] },
    });
    server.mount(contract.organizations.getRorOrganization, { body: MARINE });
    const link = server.mount(contract.organizations.linkOrganizationRor, {
      body: createOrganizationProfile({ id: "org-1", rorId: MARINE.rorId }),
    });
    const { card, setDisabled } = renderSwitchable();
    await user.type(searchBox(card), "marine");
    await user.click(
      await within(dropdown()).findByRole("button", { name: /Wageningen Marine Research/u }, FIND),
    );
    const dialog = screen.getByRole("dialog", { name: /organizations\.ror\.dialog\.title/u });
    await within(dialog).findByRole("table", {}, FIND);

    setDisabled(true);

    // Still open: the save only holds the link back.
    expect(fillDialog()).toBe(dialog);
    const linkOnly = within(dialog).getByRole("button", {
      name: "organizations.ror.dialog.linkOnly",
    });
    expect(linkOnly).toBeDisabled();
    await user.click(linkOnly);
    expect(link.called).toBe(false);

    setDisabled(false);

    expect(linkOnly).toBeEnabled();
  });

  it("keeps focus in the card when the dialog closes while the save runs", async () => {
    const user = userEvent.setup();
    server.mount(contract.organizations.searchRorOrganizations, {
      body: { organizations: [MARINE] },
    });
    server.mount(contract.organizations.getRorOrganization, { body: MARINE });
    const { card, setDisabled } = renderSwitchable();
    await user.type(searchBox(card), "marine");
    await user.click(
      await within(dropdown()).findByRole("button", { name: /Wageningen Marine Research/u }, FIND),
    );
    const dialog = screen.getByRole("dialog", { name: /organizations\.ror\.dialog\.title/u });
    await within(dialog).findByRole("table", {}, FIND);
    setDisabled(true);

    await user.click(within(dialog).getByRole("button", { name: "common.cancel" }));

    await waitFor(() => expect(fillDialog()).toBeNull());
    await waitFor(
      () =>
        expect(document.activeElement).toBe(
          card.getByRole("heading", { name: "organizations.ror.title" }),
        ),
      { timeout: 2000 },
    );
  });
});
