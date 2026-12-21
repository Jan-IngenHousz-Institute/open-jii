import { useCreateUserProfile } from "@/hooks/profile/useCreateUserProfile/useCreateUserProfile";
import { useGetUserProfile } from "@/hooks/profile/useGetUserProfile/useGetUserProfile";
import { useSetAffiliationFromRor } from "@/hooks/profile/useSetAffiliationFromRor/useSetAffiliationFromRor";
import {
  createEditableProfile,
  createRorOrganization,
  createUserProfileResponse,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import {
  act,
  createTestQueryClient,
  render,
  screen,
  userEvent,
  waitFor,
  within,
} from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { SetAffiliationFromRorBody } from "@repo/api/domains/user/user.schema";
import { toast } from "@repo/ui/hooks/use-toast";

import { ProfileInformationCard } from "./profile-information-card";

// Shorter than the suite's own limit, so a miss names what the dropdown held instead of timing out.
const FIND = { timeout: 2000 };

const USER_ID = "user-1";
const STORED = "Crop physiology lab";
const NAME = "Kwame Nkrumah University of Science and Technology";
const KNUST = createRorOrganization({ rorId: "00cb23x68", name: NAME, location: "Kumasi, Ghana" });
const KABWE = createRorOrganization({
  rorId: "02ykdz073",
  name: "Kwame Nkrumah University",
  location: "Kabwe, Zambia",
});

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

const AFFILIATION_CHANGED = {
  status: 409,
  body: {
    defined: false,
    code: "CONFLICT",
    status: 409,
    message: "The affiliation was changed since this pick started, so it was not saved",
    data: { code: "AFFILIATION_CHANGED" },
  },
};

const USE_TYPED = "settings.ProfileInformationCard.affiliationUseTyped";
const UNAVAILABLE = "settings.ProfileInformationCard.affiliationUnreachable";
const LABEL = "settings.ProfileInformationCard.affiliationLabel";

/** The profile card as the page wires it: the profile query, the profile save and the pick. */
function Page({ readOnly }: { readOnly: boolean }) {
  const { data } = useGetUserProfile(USER_ID);
  const save = useCreateUserProfile({});
  const setFromRor = useSetAffiliationFromRor();
  if (!data) return null;
  const saveFields = async (fields: Parameters<typeof save.mutateAsync>[0]) => {
    await save.mutateAsync(fields);
  };
  const pick = async (body: SetAffiliationFromRorBody) => {
    await setFromRor.mutateAsync(body);
  };
  return (
    <ProfileInformationCard
      profile={createEditableProfile({
        affiliation: data.affiliation,
        affiliationRor: data.affiliationRor,
      })}
      onSaveBio={(bio) => saveFields({ bio })}
      onSaveFields={saveFields}
      onPickAffiliation={pick}
      isPending={save.isPending || setFromRor.isPending}
      readOnly={readOnly}
    />
  );
}

const profile = (affiliation: string | null, affiliationRor: string | null = null) =>
  createUserProfileResponse({ affiliation, affiliationRor });

async function renderField({
  value = STORED,
  rorId = null,
  readOnly = false,
}: { value?: string | null; rorId?: string | null; readOnly?: boolean } = {}) {
  server.mount(contract.users.getUserProfile, { body: profile(value, rorId) });
  const profileSave = server.mount(contract.users.createUserProfile, { body: {} });
  const pick = server.mount(contract.users.setAffiliationFromRor, {
    body: { affiliation: NAME, affiliationRor: "00cb23x68" },
  });
  const queryClient = createTestQueryClient();
  const { container } = render(<Page readOnly={readOnly} />, { queryClient });
  const field = within(container);
  await field.findByText(new RegExp(LABEL));
  return { field, container, profileSave, pick, queryClient, user: userEvent.setup() };
}

type Rendered = Awaited<ReturnType<typeof renderField>>;

/** The dropdown, rendered in a portal outside the field. */
const dropdown = () => screen.getByRole("dialog", { name: "" });
const box = ({ field }: Rendered) => field.getByRole("textbox", { name: LABEL });
const line = ({ field }: Rendered) => field.getByRole("button", { name: new RegExp(LABEL) });

async function openAndType(rendered: Rendered, text: string) {
  await rendered.user.click(line(rendered));
  await rendered.user.clear(box(rendered));
  await rendered.user.type(box(rendered), text);
}

function offer(organizations = [KABWE, KNUST]) {
  return server.mount(contract.organizations.searchRorOrganizations, { body: { organizations } });
}

describe("<ProfileAffiliationSuggestions /> in the profile card", () => {
  it("shows the affiliation with the ROR chip opening its record", async () => {
    const { field } = await renderField({ value: NAME, rorId: "00cb23x68" });

    expect(field.getByText(NAME)).toBeVisible();
    expect(
      field.getByRole("link", { name: `organizations.ror.chipLabel:${NAME}` }),
    ).toHaveAttribute("href", "https://ror.org/00cb23x68");
  });

  it("shows typed text with no chip", async () => {
    const { field } = await renderField({ value: "Nyankpala Farmers' Research Group" });

    expect(field.getByText("Nyankpala Farmers' Research Group")).toBeVisible();
    expect(field.queryByRole("link")).toBeNull();
  });

  it("keeps the focused line, the same element, when a chip arrives for it", () => {
    const props = {
      onSaveBio: () => Promise.resolve(),
      onSaveFields: () => Promise.resolve(),
      onPickAffiliation: () => Promise.resolve(),
    };
    const { container, rerender } = render(
      <ProfileInformationCard profile={createEditableProfile({ affiliation: NAME })} {...props} />,
    );
    const opener = within(container).getByRole("button", { name: new RegExp(LABEL) });
    act(() => opener.focus());

    rerender(
      <ProfileInformationCard
        profile={createEditableProfile({ affiliation: NAME, affiliationRor: "00cb23x68" })}
        {...props}
      />,
    );

    expect(within(container).getByRole("link")).toBeVisible();
    expect(within(container).getByRole("button", { name: new RegExp(LABEL) })).toBe(opener);
    expect(opener).toHaveFocus();
  });

  it("is a plain line on a read-only profile, keeping its chip", async () => {
    const { field } = await renderField({ value: NAME, rorId: "00cb23x68", readOnly: true });

    expect(field.queryByRole("button")).toBeNull();
    expect(field.getByText(NAME)).toBeVisible();
    expect(field.getByRole("link", { name: `organizations.ror.chipLabel:${NAME}` })).toBeVisible();
  });

  it("opens a plain box on the stored text, focused, and asks ROR nothing until typing", async () => {
    const search = offer();
    const rendered = await renderField();

    await rendered.user.click(line(rendered));

    expect(box(rendered)).toHaveValue(STORED);
    expect(box(rendered)).toHaveFocus();
    expect(box(rendered).parentElement?.querySelector("svg")).toBeNull();
    expect(rendered.field.queryByRole("button", { name: "common.clear" })).toBeNull();
    expect(
      rendered.field.getByText("settings.ProfileInformationCard.affiliationHelp"),
    ).toBeVisible();
    expect(search.callCount).toBe(0);
  });

  it("waits half a second after typing stops before it asks ROR", async () => {
    const search = offer();
    const rendered = await renderField();

    await openAndType(rendered, "kwame nkr");
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(search.callCount).toBe(0);

    await waitFor(() => expect(search.callCount).toBe(1));
    expect(new URL(search.calls[0]?.url ?? "").searchParams.get("query")).toBe("kwame nkr");
  });

  it("lists ROR's matches with their city and country", async () => {
    offer();
    const rendered = await renderField();

    await openAndType(rendered, "kwame nkr");

    const knust = await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND);
    expect(knust).toHaveTextContent("Kumasi, Ghana");
    expect(within(dropdown()).getByRole("button", { name: /Kabwe, Zambia/ })).toBeVisible();
  });

  it("saves a picked record with its identifier and the name shown, and closes", async () => {
    offer();
    const rendered = await renderField();

    await openAndType(rendered, "kwame nkr");
    await rendered.user.click(
      await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND),
    );

    await waitFor(() => expect(rendered.pick.callCount).toBe(1));
    expect(rendered.pick.body).toEqual({
      rorId: "00cb23x68",
      shownName: NAME,
      expectedAffiliation: STORED,
      expectedAffiliationRor: null,
    });
    expect(rendered.profileSave.callCount).toBe(0);
    await waitFor(() => expect(rendered.field.queryByRole("textbox")).toBeNull());
  });

  it("sends the stored identifier with the affiliation it was saved with", async () => {
    offer();
    const rendered = await renderField({ value: "Kwame Nkrumah University", rorId: "02ykdz073" });

    await openAndType(rendered, "kwame nkr");
    await rendered.user.click(
      await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND),
    );

    await waitFor(() => expect(rendered.pick.callCount).toBe(1));
    expect(rendered.pick.body).toMatchObject({
      expectedAffiliation: "Kwame Nkrumah University",
      expectedAffiliationRor: "02ykdz073",
    });
  });

  it("sends what the editor opened on, not an affiliation the profile showed after", async () => {
    offer();
    const rendered = await renderField();
    await openAndType(rendered, "kwame nkr");
    const row = await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND);

    // An import in another tab, which the page's next read of the profile shows.
    server.mount(contract.users.getUserProfile, {
      body: profile("Wageningen University & Research", "04qw24q55"),
    });
    await act(() => rendered.queryClient.invalidateQueries());
    await rendered.user.click(row);

    await waitFor(() => expect(rendered.pick.callCount).toBe(1));
    expect(rendered.pick.body).toMatchObject({
      expectedAffiliation: STORED,
      expectedAffiliationRor: null,
    });
  });

  it("says the affiliation changed elsewhere, and stays open with what was typed", async () => {
    offer();
    const rendered = await renderField();
    server.mount(contract.users.setAffiliationFromRor, AFFILIATION_CHANGED);

    await openAndType(rendered, "kwame nkr");
    await rendered.user.click(
      await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND),
    );

    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith({
        description: "settings.saveConflict",
        variant: "destructive",
      }),
    );
    await waitFor(() => expect(box(rendered)).toBeEnabled());
    expect(box(rendered)).toHaveValue("kwame nkr");
  });

  it("after a pick refused as changed elsewhere, picks again against the affiliation read since", async () => {
    offer();
    const rendered = await renderField();
    server.mount(contract.users.setAffiliationFromRor, AFFILIATION_CHANGED);
    // What the refused pick's refetch of the profile answers.
    server.mount(contract.users.getUserProfile, {
      body: profile("Wageningen University & Research", "04qw24q55"),
    });
    await openAndType(rendered, "kwame nkr");
    await rendered.user.click(
      await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND),
    );
    await waitFor(() =>
      expect(vi.mocked(toast)).toHaveBeenCalledWith({
        description: "settings.saveConflict",
        variant: "destructive",
      }),
    );
    await waitFor(() => expect(box(rendered)).toBeEnabled());

    const second = server.mount(contract.users.setAffiliationFromRor, {
      body: { affiliation: NAME, affiliationRor: "00cb23x68" },
    });
    await rendered.user.click(
      await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND),
    );

    await waitFor(() => expect(second.callCount).toBe(1));
    expect(second.body).toMatchObject({
      expectedAffiliation: "Wageningen University & Research",
      expectedAffiliationRor: "04qw24q55",
    });
    await waitFor(() => expect(rendered.field.queryByRole("textbox")).toBeNull());
  });

  it("closes onto the new affiliation with its chip, the line keeping focus, when the profile answers late", async () => {
    offer();
    const rendered = await renderField();
    await openAndType(rendered, "kwame nkr");
    const row = await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND);
    // The refreshed profile takes a while to answer, as it can on a slow connection.
    server.mount(contract.users.getUserProfile, {
      body: profile(NAME, "00cb23x68"),
      delay: 400,
    });

    await rendered.user.click(row);
    await waitFor(() => expect(rendered.field.queryByRole("textbox")).toBeNull(), {
      timeout: 3000,
    });

    expect(rendered.field.queryByText(STORED)).toBeNull();
    expect(rendered.field.getByText(NAME)).toBeVisible();
    expect(
      rendered.field.getByRole("link", { name: `organizations.ror.chipLabel:${NAME}` }),
    ).toBeVisible();
    await waitFor(() => expect(line(rendered)).toHaveFocus());
  });

  it("keeps the editor open with what was typed when a pick fails", async () => {
    offer();
    const rendered = await renderField();
    server.mount(contract.users.setAffiliationFromRor, UNREACHABLE);

    await openAndType(rendered, "kwame nkr");
    await rendered.user.click(
      await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND),
    );

    await waitFor(() => expect(box(rendered)).toBeEnabled());
    expect(box(rendered)).toHaveValue("kwame nkr");
  });

  it.each([
    [
      "the typed row",
      async (rendered: Rendered) =>
        rendered.user.click(
          await within(dropdown()).findByRole("button", { name: new RegExp(USE_TYPED) }, FIND),
        ),
    ],
    [
      "the tick",
      (rendered: Rendered) =>
        rendered.user.click(rendered.field.getByRole("button", { name: "settings.save" })),
    ],
    ["Enter", (rendered: Rendered) => rendered.user.keyboard("{Enter}")],
  ])("saves the text as typed through %s, asking for no record", async (_, save) => {
    offer();
    const rendered = await renderField();

    await openAndType(rendered, "kwame nkr");
    await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND);
    await save(rendered);

    await waitFor(() => expect(rendered.profileSave.callCount).toBe(1));
    expect(rendered.profileSave.body).toEqual({ affiliation: "kwame nkr" });
    expect(rendered.pick.callCount).toBe(0);
    await waitFor(() => expect(rendered.field.queryByRole("textbox")).toBeNull());
  });

  it("clears the affiliation when the box is emptied and saved", async () => {
    const rendered = await renderField();

    await rendered.user.click(line(rendered));
    await rendered.user.clear(box(rendered));
    await rendered.user.keyboard("{Enter}");

    await waitFor(() => expect(rendered.profileSave.callCount).toBe(1));
    expect(rendered.profileSave.body).toEqual({ affiliation: null });
  });

  it("refuses text longer than an affiliation holds, sending nothing", async () => {
    const rendered = await renderField();

    await rendered.user.click(line(rendered));
    await rendered.user.clear(box(rendered));
    await rendered.user.click(box(rendered));
    await rendered.user.paste("x".repeat(201));
    await rendered.user.click(rendered.field.getByRole("button", { name: "settings.save" }));

    const message = rendered.field.getByText(/^settings\.ProfileInformationCard\.tooLong/);
    expect(message).toBeVisible();
    expect(box(rendered)).toHaveAttribute("aria-invalid", "true");
    expect(box(rendered)).toHaveAccessibleDescription(message.textContent);
    expect(rendered.profileSave.callCount).toBe(0);
  });

  it("closes on unchanged text with no request, and offers no typed row for it", async () => {
    offer([KNUST]);
    const rendered = await renderField();

    await openAndType(rendered, STORED);
    await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND);
    expect(within(dropdown()).queryByRole("button", { name: new RegExp(USE_TYPED) })).toBeNull();
    await rendered.user.keyboard("{Enter}");

    await waitFor(() => expect(rendered.field.queryByRole("textbox")).toBeNull());
    expect(rendered.profileSave.callCount).toBe(0);
    expect(rendered.pick.callCount).toBe(0);
  });

  it("keeps the typed row out of the scrolling list under ten matches", async () => {
    offer(
      Array.from({ length: 10 }, (_, i) =>
        createRorOrganization({ rorId: `0${i}aaaaa${i}0`, name: `Farmers group ${i}` }),
      ),
    );
    const rendered = await renderField();

    await openAndType(rendered, "Nyankpala Farmers' Research Group");
    await within(dropdown()).findByRole("button", { name: /Farmers group 9/ }, FIND);
    const typed = within(dropdown()).getByRole("button", { name: new RegExp(USE_TYPED) });
    const list = dropdown().querySelector<HTMLElement>("[data-picker-list]");
    if (!list) throw new Error("The dropdown has no scrolling list");

    expect(within(list).getAllByRole("button", { name: /Farmers group/ })).toHaveLength(10);
    expect(list).toHaveClass("overflow-y-auto");
    expect(list.contains(typed)).toBe(false);
  });

  it("offers the typed row while the search is still loading", async () => {
    server.mount(contract.organizations.searchRorOrganizations, { delay: "infinite" });
    const rendered = await renderField();

    await openAndType(rendered, "kwame nkr");

    expect(within(dropdown()).getByText("common.loading")).toBeVisible();
    expect(within(dropdown()).getByRole("button", { name: new RegExp(USE_TYPED) })).toBeVisible();
  });

  it("says nothing matches and still offers the typed row", async () => {
    offer([]);
    const rendered = await renderField();

    await openAndType(rendered, "nyankpala");

    expect(
      await within(dropdown()).findByText("organizations.ror.noMatch", {}, FIND),
    ).toBeVisible();
    expect(within(dropdown()).getByRole("button", { name: new RegExp(USE_TYPED) })).toBeVisible();
  });

  it("keeps focus in the box when the dropdown is pressed outside its buttons", async () => {
    offer([]);
    const rendered = await renderField();

    await openAndType(rendered, "nyankpala");
    await rendered.user.click(
      await within(dropdown()).findByText("organizations.ror.noMatch", {}, FIND),
    );

    expect(box(rendered)).toHaveFocus();
    expect(dropdown()).toBeVisible();
  });

  it("says suggestions are unavailable, keeps the typed row, Try again asks again, and the tick still saves", async () => {
    const unreachable = server.mount(contract.organizations.searchRorOrganizations, UNREACHABLE);
    const rendered = await renderField();

    await openAndType(rendered, "kwame nkr");
    expect(await within(dropdown()).findByText(UNAVAILABLE, {}, FIND)).toBeVisible();
    expect(within(dropdown()).getByRole("button", { name: new RegExp(USE_TYPED) })).toBeVisible();
    const asked = unreachable.callCount;
    await rendered.user.click(within(dropdown()).getByRole("button", { name: "errors.tryAgain" }));
    await waitFor(() => expect(unreachable.callCount).toBe(asked + 1));
    expect(box(rendered)).toHaveFocus();

    await rendered.user.click(rendered.field.getByRole("button", { name: "settings.save" }));

    await waitFor(() => expect(rendered.profileSave.body).toEqual({ affiliation: "kwame nkr" }));
  });

  it.each([
    ["the search limit", { status: 429, body: {} }],
    ["any other failure", { status: 500, body: {} }],
  ])("says suggestions are unavailable after %s, never the stock line", async (_, answer) => {
    server.mount(contract.organizations.searchRorOrganizations, answer);
    const rendered = await renderField();

    await openAndType(rendered, "kwame nkr");

    expect(await within(dropdown()).findByText(UNAVAILABLE, {}, FIND)).toBeVisible();
    expect(within(dropdown()).queryByText("common.searchFailed")).toBeNull();
    expect(within(dropdown()).getByRole("button", { name: new RegExp(USE_TYPED) })).toBeVisible();
  });

  it("greys a record whose name is longer than an affiliation holds", async () => {
    offer([createRorOrganization({ rorId: "00cb23x68", name: "x".repeat(201) })]);
    const rendered = await renderField();

    await openAndType(rendered, "xx");

    const row = await within(dropdown()).findByRole("button", { name: /x{201}/ }, FIND);
    expect(row).toBeDisabled();
    expect(row).toHaveTextContent("settings.ProfileInformationCard.affiliationTooLongForOpenJii");
  });

  it("closes the list on Escape first, and the editor on the next", async () => {
    offer();
    const rendered = await renderField();

    await openAndType(rendered, "kwame nkr");
    await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND);
    await rendered.user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "" })).toBeNull());
    expect(box(rendered)).toHaveValue("kwame nkr");

    await rendered.user.keyboard("{Escape}");

    expect(rendered.field.queryByRole("textbox")).toBeNull();
    expect(rendered.profileSave.callCount).toBe(0);
  });

  it("turns the box, the rows, the typed row and both buttons off while a pick is in flight", async () => {
    offer();
    const rendered = await renderField();
    server.mount(contract.users.setAffiliationFromRor, { delay: "infinite" });

    await openAndType(rendered, "kwame nkr");
    await rendered.user.click(
      await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND),
    );

    await waitFor(() => expect(box(rendered)).toBeDisabled());
    expect(within(dropdown()).getByRole("button", { name: /Kabwe, Zambia/ })).toBeDisabled();
    expect(within(dropdown()).getByRole("button", { name: new RegExp(USE_TYPED) })).toBeDisabled();
    expect(rendered.field.getByRole("button", { name: "settings.save" })).toBeDisabled();
    expect(rendered.field.getByRole("button", { name: "settings.cancel" })).toBeDisabled();
  });

  it("stays open through a failed pick that turned the box off, and focuses it again", async () => {
    offer();
    const rendered = await renderField();
    server.mount(contract.users.setAffiliationFromRor, { ...UNREACHABLE, delay: 300 });

    await openAndType(rendered, "kwame nkr");
    await rendered.user.click(
      await within(dropdown()).findByRole("button", { name: new RegExp(NAME) }, FIND),
    );
    await waitFor(() => expect(box(rendered)).toBeDisabled());
    // A browser takes focus from a box that is turned off; here it goes somewhere outside.
    const elsewhere = document.body.appendChild(document.createElement("button"));
    act(() => elsewhere.focus());
    elsewhere.remove();
    expect(box(rendered)).not.toHaveFocus();

    await waitFor(() => expect(box(rendered)).toBeEnabled());
    expect(box(rendered)).toHaveValue("kwame nkr");
    expect(box(rendered)).toHaveFocus();
  });

  it("closes without saving when focus leaves the editor", async () => {
    const rendered = await renderField();

    await openAndType(rendered, "Somewhere else");
    await rendered.user.click(document.body);

    expect(rendered.field.queryByRole("textbox")).toBeNull();
    expect(rendered.profileSave.callCount).toBe(0);
  });
});
