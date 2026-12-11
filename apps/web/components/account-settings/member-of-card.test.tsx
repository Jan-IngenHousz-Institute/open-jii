import { createMyOrganization } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { MyOrganization } from "@repo/api/domains/organization/organization.schema";
import { useSession } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { MemberOfCard } from "./member-of-card";

const C = "settings.MemberOfCard";

function mockSession(user: { id: string } | null) {
  vi.mocked(useSession).mockReturnValue({
    data: user ? { user } : null,
    isPending: false,
  } as ReturnType<typeof useSession>);
}

const consortium = createMyOrganization({
  id: "org-consortium",
  name: "Cowpea Drought Consortium",
  visibility: "public",
  role: "member",
});
const lab = createMyOrganization({
  id: "org-lab",
  name: "KNUST Plant Physiology Lab",
  visibility: "public",
  role: "owner",
  showOnProfile: true,
});
const secret = createMyOrganization({
  id: "org-secret",
  name: "Breeding Programme",
  visibility: "private",
});
const personal = createMyOrganization({
  id: "org-personal",
  name: "Amara Mensah's workspace",
  visibility: "public",
  isPersonal: true,
  role: "owner",
});

/** Serves the list as it stands, so a write the test makes shows up on the refetch. */
function mountMyOrganizations(initial: MyOrganization[]) {
  const state = { organizations: initial };
  const spy = server.mount(contract.organizations.listMyOrganizations, {
    body: () => state.organizations,
  });
  return { spy, state };
}

const switchFor = (name: string) =>
  screen.getByRole("switch", { name: `${C}.showOnProfile ${name}` });

describe("MemberOfCard", () => {
  beforeEach(() => {
    mockSession({ id: "user-1" });
  });

  afterEach(() => {
    mockSession(null);
  });

  it("lists the public organizations by name, leaving out private ones and the personal workspace", async () => {
    mountMyOrganizations([lab, secret, personal, consortium]);
    render(<MemberOfCard />);

    const list = await screen.findByRole("list");
    const names = within(list)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(names).toEqual(["Cowpea Drought Consortium", "KNUST Plant Physiology Lab"]);
    expect(screen.queryByText("Breeding Programme")).not.toBeInTheDocument();
    expect(screen.queryByText("Amara Mensah's workspace")).not.toBeInTheDocument();
    expect(screen.getByText(`${C}.help`)).toBeInTheDocument();
  });

  it("links each name to the organization's page and shows the caller's role", async () => {
    mountMyOrganizations([lab]);
    render(<MemberOfCard />);

    expect(await screen.findByRole("link", { name: lab.name })).toHaveAttribute(
      "href",
      "/en-US/platform/organizations/org-lab",
    );
    expect(screen.getByText("organizations.roles.owner")).toBeInTheDocument();
  });

  it("shows each organization's stored choice on its switch", async () => {
    mountMyOrganizations([lab, consortium]);
    render(<MemberOfCard />);

    await screen.findByRole("list");
    expect(switchFor(lab.name)).toBeChecked();
    expect(switchFor(consortium.name)).not.toBeChecked();
  });

  it("sends { showOnProfile: true } for the organization switched on and keeps it on", async () => {
    const { state } = mountMyOrganizations([consortium]);
    const patch = server.mount(contract.organizations.setOrganizationProfileDisplay, {
      body: () => {
        state.organizations = [{ ...consortium, showOnProfile: true }];
        return { showOnProfile: true };
      },
    });
    const user = userEvent.setup();
    render(<MemberOfCard />);

    await user.click(await screen.findByRole("switch"));

    await waitFor(() => expect(patch.called).toBe(true));
    expect(patch.params.id).toBe("org-consortium");
    expect(patch.body).toEqual({ showOnProfile: true });
    await waitFor(() => expect(switchFor(consortium.name)).not.toBeDisabled());
    expect(switchFor(consortium.name)).toBeChecked();
  });

  it("disables every switch and sends nothing when read-only", async () => {
    mountMyOrganizations([consortium, lab]);
    const patch = server.mount(contract.organizations.setOrganizationProfileDisplay, {
      body: { showOnProfile: true },
    });
    const user = userEvent.setup();
    render(<MemberOfCard readOnly />);

    await screen.findAllByRole("switch");
    expect(switchFor(consortium.name)).toBeDisabled();
    expect(switchFor(lab.name)).toBeDisabled();
    await user.click(switchFor(consortium.name));
    expect(patch.called).toBe(false);
  });

  it("shows every choice off while read-only, dropping a private one listed only because it was on", async () => {
    const gonePrivate = createMyOrganization({
      id: "org-gone-private",
      name: "Field Station Ghana",
      visibility: "private",
      role: "member",
      showOnProfile: true,
    });
    // The cached list still holds the choices made before the account was deactivated.
    mountMyOrganizations([gonePrivate, consortium, lab]);
    render(<MemberOfCard readOnly />);

    const list = await screen.findByRole("list");
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Cowpea Drought Consortium", "KNUST Plant Physiology Lab"]);
    expect(switchFor(consortium.name)).not.toBeChecked();
    expect(switchFor(lab.name)).not.toBeChecked();
    expect(switchFor(lab.name)).toBeDisabled();
  });

  it("shows a switch off while read-only, even with a request to turn it on still pending", async () => {
    mountMyOrganizations([consortium, lab]);
    let release: () => void = () => undefined;
    server.mount(contract.organizations.setOrganizationProfileDisplay, {
      body: { showOnProfile: true },
      unblock: new Promise<void>((resolve) => {
        release = resolve;
      }),
    });
    const user = userEvent.setup();
    const { rerender } = render(<MemberOfCard />);
    await screen.findByRole("list");
    await user.click(switchFor(consortium.name));
    await waitFor(() => expect(switchFor(consortium.name)).toBeChecked());

    rerender(<MemberOfCard readOnly />);

    expect(switchFor(consortium.name)).not.toBeChecked();
    expect(switchFor(consortium.name)).toBeDisabled();
    release();
  });

  it("disables the switch while its save is pending", async () => {
    mountMyOrganizations([consortium, lab]);
    let release: () => void = () => undefined;
    server.mount(contract.organizations.setOrganizationProfileDisplay, {
      body: { showOnProfile: true },
      unblock: new Promise<void>((resolve) => {
        release = resolve;
      }),
    });
    const user = userEvent.setup();
    render(<MemberOfCard />);

    await screen.findByRole("list");
    await user.click(switchFor(consortium.name));

    await waitFor(() => expect(switchFor(consortium.name)).toBeDisabled());
    expect(switchFor(consortium.name)).toBeChecked();
    expect(switchFor(lab.name)).not.toBeDisabled();

    release();
    await waitFor(() => expect(switchFor(consortium.name)).not.toBeDisabled());
  });

  it("shows the toast and returns the switch when the save fails", async () => {
    mountMyOrganizations([consortium]);
    server.mount(contract.organizations.setOrganizationProfileDisplay, {
      status: 500,
      body: { message: "boom" },
    });
    const user = userEvent.setup();
    render(<MemberOfCard />);

    await user.click(await screen.findByRole("switch"));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        description: `${C}.saveFailed`,
        variant: "destructive",
      }),
    );
    await waitFor(() => expect(switchFor(consortium.name)).not.toBeDisabled());
    expect(switchFor(consortium.name)).not.toBeChecked();
  });

  it("keeps a private organization listed while it is switched on, with the badge and why", async () => {
    const gonePrivate = createMyOrganization({
      id: "org-gone-private",
      name: "Field Station Ghana",
      visibility: "private",
      role: "member",
      showOnProfile: true,
    });
    mountMyOrganizations([gonePrivate, secret, consortium]);
    render(<MemberOfCard />);

    const list = await screen.findByRole("list");
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Cowpea Drought Consortium", "Field Station Ghana"]);
    expect(screen.getAllByText("resourceVisibility.privateStatus")).toHaveLength(1);
    expect(screen.getByText(`${C}.privateNote`)).toBeInTheDocument();
    expect(switchFor(gonePrivate.name)).toBeChecked();
    expect(switchFor(gonePrivate.name)).toHaveAccessibleDescription(`${C}.privateNote`);
  });

  it("sends { showOnProfile: false } when a private organization is switched off, and drops it", async () => {
    const gonePrivate = createMyOrganization({
      id: "org-gone-private",
      name: "Field Station Ghana",
      visibility: "private",
      showOnProfile: true,
    });
    const { state } = mountMyOrganizations([gonePrivate, consortium]);
    const patch = server.mount(contract.organizations.setOrganizationProfileDisplay, {
      body: () => {
        state.organizations = [{ ...gonePrivate, showOnProfile: false }, consortium];
        return { showOnProfile: false };
      },
    });
    const user = userEvent.setup();
    render(<MemberOfCard />);

    await screen.findByRole("list");
    await user.click(switchFor(gonePrivate.name));

    await waitFor(() => expect(patch.called).toBe(true));
    expect(patch.params.id).toBe("org-gone-private");
    expect(patch.body).toEqual({ showOnProfile: false });
    await waitFor(() => expect(screen.queryByText(gonePrivate.name)).not.toBeInTheDocument());
  });

  it("says so with a link to the directory when no organization is public", async () => {
    mountMyOrganizations([secret, personal]);
    render(<MemberOfCard />);

    expect(await screen.findByText(`${C}.empty`)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: `${C}.browse` })).toHaveAttribute(
      "href",
      "/en-US/platform/organizations",
    );
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("says the organizations could not be loaded when the read fails, not that there are none", async () => {
    server.mount(contract.organizations.listMyOrganizations, {
      status: 500,
      body: { message: "boom" },
    });
    render(<MemberOfCard />);

    expect(await screen.findByRole("alert")).toHaveTextContent(`${C}.loadFailed`);
    expect(screen.queryByText(`${C}.empty`)).not.toBeInTheDocument();
  });

  it("shows the loading line while the read is in flight", () => {
    server.mount(contract.organizations.listMyOrganizations, { body: [], delay: "infinite" });
    render(<MemberOfCard />);

    expect(screen.getByRole("status")).toHaveTextContent(`${C}.loading`);
  });
});
