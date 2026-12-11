import { act, fireEvent, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { ORPCError } from "@orpc/client";
import { useState } from "react";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

import type { ProfileLink } from "@repo/api/domains/user/user.schema";

import { ProfileLinksField } from "./profile-links-field";

const P = "settings.ProfileInformationCard";
const lab: ProfileLink = { label: "Lab website", url: "https://knust.edu.gh/plant-physiology" };
const scholar: ProfileLink = { label: "Google Scholar", url: "https://scholar.google.com/x" };

function setup(links: ProfileLink[] = [lab, scholar]) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<ProfileLinksField links={links} onSave={onSave} />);
  return { onSave, user: userEvent.setup() };
}

const openEditor = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: new RegExp(`${P}.linksHeading`) }));

const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "settings.save" }));

describe("ProfileLinksField", () => {
  it("shows each link as its label and a real link that opens in a new tab", () => {
    setup();

    expect(screen.getByText("Lab website")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: lab.url });
    expect(link).toHaveAttribute("href", lab.url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText(`${P}.countOfMax:5:2`)).toBeInTheDocument();
  });

  it("shows two identical links without a duplicate-key warning", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setup([lab, lab]);

    expect(screen.getAllByRole("link", { name: lab.url })).toHaveLength(2);
    expect(consoleError.mock.calls.flat().join(" ")).not.toContain("same key");
    consoleError.mockRestore();
  });

  it("shows the empty prompt without links", () => {
    setup([]);

    expect(screen.getByText(`${P}.linksEmpty`)).toBeInTheDocument();
  });

  it("adds a row and saves the links", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await user.click(screen.getByRole("button", { name: `${P}.addLink` }));
    await user.type(screen.getByLabelText(`${P}.linkLabel 3`), "ORCID");
    await user.type(screen.getByLabelText(`${P}.linkAddress 3`), "https://orcid.org/0000");
    await save(user);

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        [lab, scholar, { label: "ORCID", url: "https://orcid.org/0000" }],
        [lab, scholar],
      ),
    );
  });

  it("removes a row and saves the rest", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await user.click(screen.getByRole("button", { name: `${P}.removeLinkNamed:Lab website` }));
    await save(user);

    await waitFor(() => expect(onSave).toHaveBeenCalledWith([scholar], [lab, scholar]));
  });

  it("shows a bad address under that row's address and saves nothing", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    const address = screen.getByLabelText(`${P}.linkAddress 2`);
    await user.clear(address);
    await user.type(address, "scholar.google.com/x");
    await save(user);

    expect(address).toHaveAttribute("aria-invalid", "true");
    expect(address).toHaveAccessibleDescription(`${P}.linkAddressInvalid`);
    expect(screen.getByLabelText(`${P}.linkAddress 1`)).not.toHaveAttribute("aria-invalid");
    expect(screen.getByLabelText(`${P}.linkLabel 2`)).not.toHaveAttribute("aria-invalid");
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each(["javascript:alert(1)", "data:text/html,x"])("refuses the address %s", async (url) => {
    const { user, onSave } = setup([lab]);

    await openEditor(user);
    const address = screen.getByLabelText(`${P}.linkAddress 1`);
    await user.clear(address);
    await user.click(address);
    await user.paste(url);
    await save(user);

    expect(address).toHaveAccessibleDescription(`${P}.linkAddressInvalid`);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows an empty label under that row's label and saves nothing", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await user.clear(screen.getByLabelText(`${P}.linkLabel 1`));
    await save(user);

    expect(screen.getByLabelText(`${P}.linkLabel 1`)).toHaveAccessibleDescription(
      `${P}.linkLabelMissing`,
    );
    expect(screen.getByLabelText(`${P}.linkAddress 1`)).not.toHaveAttribute("aria-invalid");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("hides Add link at five rows and shows the limit line", async () => {
    const { user } = setup();

    await openEditor(user);
    for (let i = 0; i < 3; i++) {
      await user.click(screen.getByRole("button", { name: `${P}.addLink` }));
    }

    expect(screen.queryByRole("button", { name: `${P}.addLink` })).not.toBeInTheDocument();
    expect(screen.getByText(`${P}.linksLimit`)).toBeInTheDocument();
  });

  it("drops a row left empty rather than refusing it", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await user.click(screen.getByRole("button", { name: `${P}.addLink` }));
    await save(user);

    await waitFor(() => expect(onSave).toHaveBeenCalledWith([lab, scholar], [lab, scholar]));
  });

  it("hands up the list it opened with across a refetch and a failed save, and stays open after the failure", async () => {
    const group: ProfileLink = { label: "Group", url: "https://group.example.org" };
    const onSave = vi.fn().mockRejectedValue(new Error("offline"));
    const user = userEvent.setup();
    const { rerender } = render(<ProfileLinksField links={[lab, scholar]} onSave={onSave} />);
    await openEditor(user);

    // A refetch brings another tab's link while the editor is open.
    rerender(<ProfileLinksField links={[lab, scholar, group]} onSave={onSave} />);
    await save(user);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenLastCalledWith([lab, scholar], [lab, scholar]);
    expect(screen.getByLabelText(`${P}.linkLabel 1`)).toHaveValue(lab.label);

    await save(user);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenLastCalledWith([lab, scholar], [lab, scholar]);
  });

  it("closes onto the stored list, focus on the opener, when a save is refused for a list changed elsewhere", async () => {
    const group: ProfileLink = { label: "Group", url: "https://group.example.org" };
    const changedElsewhere = new ORPCError("CONFLICT", {
      status: 409,
      message: "The list was changed since this edit started",
      data: { code: "CONFLICT" },
    });
    function ChangedElsewhere() {
      const [links, setLinks] = useState([lab, scholar]);
      return (
        <ProfileLinksField
          links={links}
          onSave={() => {
            // Refused, and the refetch that follows brings the other tab's link.
            setLinks([lab, scholar, group]);
            return Promise.reject(changedElsewhere);
          }}
        />
      );
    }
    const user = userEvent.setup();
    render(<ChangedElsewhere />);
    await openEditor(user);
    await user.clear(screen.getByLabelText(`${P}.linkLabel 1`));
    await user.type(screen.getByLabelText(`${P}.linkLabel 1`), "Typed here");

    await save(user);

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "settings.save" })).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Group")).toBeInTheDocument();
    expect(screen.queryByText("Typed here")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(`${P}.linksHeading`) })).toHaveFocus();
  });

  it("cancels without saving", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await user.clear(screen.getByLabelText(`${P}.linkLabel 1`));
    await user.click(screen.getByRole("button", { name: "settings.cancel" }));

    expect(screen.getByText("Lab website")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("opens with focus in the first label", async () => {
    const { user } = setup();

    await openEditor(user);

    expect(document.activeElement).toBe(screen.getByLabelText(`${P}.linkLabel 1`));
  });

  it("opens on one blank row when there are no links", async () => {
    const { user } = setup([]);

    await openEditor(user);

    expect(screen.getByLabelText(`${P}.linkLabel 1`)).toHaveValue("");
    expect(screen.getByLabelText(`${P}.linkAddress 1`)).toHaveValue("");
    expect(screen.queryByLabelText(`${P}.linkLabel 2`)).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByLabelText(`${P}.linkLabel 1`));
  });

  it("stays open with what was typed when focus moves on to another control", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(
      <>
        <ProfileLinksField links={[lab]} onSave={onSave} />
        <button type="button">elsewhere</button>
      </>,
    );

    await openEditor(user);
    await user.click(screen.getByRole("button", { name: `${P}.addLink` }));
    await user.type(screen.getByLabelText(`${P}.linkLabel 2`), "Group page");
    screen.getByRole("button", { name: "settings.save" }).focus();
    await user.tab();

    expect(screen.getByRole("button", { name: "elsewhere" })).toHaveFocus();
    expect(screen.getByRole("group")).toBeInTheDocument();
    expect(screen.getByLabelText(`${P}.linkLabel 2`)).toHaveValue("Group page");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("stays open with its rows on an Escape that belongs to an input method", async () => {
    const { user } = setup();
    await openEditor(user);
    await user.clear(screen.getByLabelText(`${P}.linkLabel 1`));
    await user.type(screen.getByLabelText(`${P}.linkLabel 1`), "ラボ");

    fireEvent.keyDown(screen.getByLabelText(`${P}.linkLabel 1`), {
      key: "Escape",
      isComposing: true,
    });

    expect(screen.getByRole("button", { name: "settings.save" })).toBeInTheDocument();
    expect(screen.getByLabelText(`${P}.linkLabel 1`)).toHaveValue("ラボ");
    expect(screen.getByLabelText(`${P}.linkLabel 2`)).toHaveValue(scholar.label);
  });

  it("closes on Escape and returns focus to the heading", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await user.keyboard("{Escape}");

    expect(screen.queryByLabelText(`${P}.linkLabel 1`)).not.toBeInTheDocument();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: new RegExp(`${P}.linksHeading`) }),
    );
    expect(onSave).not.toHaveBeenCalled();
  });

  it("returns focus to the heading after a save", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await save(user);

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: new RegExp(`${P}.linksHeading`) }),
      ),
    );
  });

  it("names each remove button by its label, or by its number when it has none", async () => {
    const { user } = setup();

    await openEditor(user);
    await user.click(screen.getByRole("button", { name: `${P}.addLink` }));

    expect(
      screen.getByRole("button", { name: `${P}.removeLinkNamed:Google Scholar` }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `${P}.removeLinkNumbered:3` })).toBeInTheDocument();
  });

  it("stays open with the rows as typed and leaves no unhandled rejection when the save fails", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      let failSave: (error: Error) => void = () => undefined;
      const onSave = vi.fn(
        () =>
          new Promise<void>((_, reject) => {
            failSave = reject;
          }),
      );
      const user = userEvent.setup();
      render(<ProfileLinksField links={[lab]} onSave={onSave} />);

      await openEditor(user);
      await user.clear(screen.getByLabelText(`${P}.linkLabel 1`));
      await user.type(screen.getByLabelText(`${P}.linkLabel 1`), "Group page");
      await save(user);
      expect(onSave).toHaveBeenCalledTimes(1);
      await act(async () => {
        failSave(new Error("offline"));
        await Promise.resolve();
      });
      // A keystroke rendered after the failure means the rejection has been dealt with.
      await user.type(screen.getByLabelText(`${P}.linkLabel 1`), "!");

      expect(screen.getByLabelText(`${P}.linkLabel 1`)).toHaveValue("Group page!");
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("shows the links and no editor when read-only", () => {
    render(<ProfileLinksField links={[lab]} onSave={vi.fn()} readOnly />);

    expect(screen.getByRole("link", { name: lab.url })).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("ProfileLinksField reordering", () => {
  // jsdom lays nothing out, so each row gets a box by its place in the list for dnd-kit to measure.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const row = this.closest("li");
      const index = row?.parentElement ? [...row.parentElement.children].indexOf(row) : 0;
      return new DOMRect(0, index * 100, 300, 80);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const handle = (name: string) =>
    screen.getByRole("button", { name: `${P}.reorderLinkNamed:${name}` });

  const labels = () =>
    screen
      .getAllByPlaceholderText(`${P}.linkLabel`)
      .map((input) => (input as HTMLInputElement).value);

  // dnd-kit's keyboard sensor: space lifts, an arrow moves, space drops.
  const moveDown = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    handle(name).focus();
    await user.keyboard("[Space]");
    await user.keyboard("[ArrowDown]");
    await user.keyboard("[Space]");
  };

  it("saves the links in the order they were moved into, and sends nothing on the drop", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await moveDown(user, lab.label);

    await waitFor(() => expect(labels()).toEqual([scholar.label, lab.label]));
    expect(onSave).not.toHaveBeenCalled();
    await save(user);
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([scholar, lab], [lab, scholar]));
  });

  it("restores the saved order when the edit is cancelled", async () => {
    const { user, onSave } = setup();

    await openEditor(user);
    await moveDown(user, lab.label);
    await waitFor(() => expect(labels()).toEqual([scholar.label, lab.label]));
    await user.click(screen.getByRole("button", { name: "settings.cancel" }));

    expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      `${lab.label} ${lab.url}`,
      `${scholar.label} ${scholar.url}`,
    ]);
    await openEditor(user);
    expect(labels()).toEqual([lab.label, scholar.label]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("cancels only the drag on Escape, keeping the editor open in the saved order", async () => {
    const { user } = setup();

    await openEditor(user);
    handle(lab.label).focus();
    await user.keyboard("[Space]");
    await user.keyboard("[ArrowDown]");
    await user.keyboard("{Escape}");

    expect(screen.getByRole("group")).toBeInTheDocument();
    await waitFor(() => expect(labels()).toEqual([lab.label, scholar.label]));
  });

  it("keeps a row's error with that row after it moves", async () => {
    const { user } = setup([lab, scholar]);

    await openEditor(user);
    const firstAddress = screen.getByLabelText(`${P}.linkAddress 1`);
    await user.clear(firstAddress);
    await user.type(firstAddress, "not a link");
    await save(user);
    expect(screen.getByLabelText(`${P}.linkAddress 1`)).toHaveAccessibleDescription(
      `${P}.linkAddressInvalid`,
    );

    await moveDown(user, lab.label);

    await waitFor(() => expect(labels()).toEqual([scholar.label, lab.label]));
    expect(screen.getByLabelText(`${P}.linkAddress 2`)).toHaveValue("not a link");
    expect(screen.getByLabelText(`${P}.linkAddress 2`)).toHaveAccessibleDescription(
      `${P}.linkAddressInvalid`,
    );
    expect(screen.getByLabelText(`${P}.linkAddress 1`)).not.toHaveAttribute("aria-invalid");
  });

  it("keeps focus on the handle of the row that moved", async () => {
    const { user } = setup();

    await openEditor(user);
    await moveDown(user, lab.label);

    await waitFor(() => expect(labels()).toEqual([scholar.label, lab.label]));
    expect(handle(lab.label)).toHaveFocus();
  });

  it("names each handle by its label, or by its number when it has none", async () => {
    const { user } = setup([lab]);

    await openEditor(user);
    await user.click(screen.getByRole("button", { name: `${P}.addLink` }));

    expect(handle(lab.label)).toBeEnabled();
    expect(screen.getByRole("button", { name: `${P}.reorderLinkNumbered:2` })).toBeEnabled();
  });

  it("disables the only handle when there is one row", async () => {
    const { user } = setup([lab]);

    await openEditor(user);

    expect(handle(lab.label)).toBeDisabled();
  });
});
