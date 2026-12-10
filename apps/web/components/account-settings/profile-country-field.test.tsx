import { act, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { useState } from "react";
import { describe, it, expect, vi } from "vitest";

import type { CountryCode } from "@repo/api/domains/user/country-codes";

import { ProfileCountryField } from "./profile-country-field";

function setup(value: CountryCode | null = null) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<ProfileCountryField value={value} onSave={onSave} />);
  return { onSave, user: userEvent.setup() };
}

let finishSave = () => undefined;

/** Holds isPending true until the test finishes the save, as the page's mutation does. */
function SlowSave() {
  const [value, setValue] = useState<CountryCode | null>("NL");
  const [isPending, setIsPending] = useState(false);
  const onSave = (next: CountryCode | null) => {
    setIsPending(true);
    return new Promise<void>((resolve) => {
      finishSave = () => {
        setValue(next);
        setIsPending(false);
        resolve();
      };
    });
  };
  return <ProfileCountryField value={value} onSave={onSave} isPending={isPending} />;
}

const optionNames = () =>
  within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent);

describe("ProfileCountryField", () => {
  it("shows the chosen country by its name in the page's locale", () => {
    setup("GH");

    expect(
      screen.getByRole("button", { name: "settings.ProfileInformationCard.countryLabel: Ghana" }),
    ).toBeInTheDocument();
  });

  it("shows the empty prompt without a country", () => {
    setup();

    expect(screen.getByText("settings.ProfileInformationCard.countryEmpty")).toHaveClass(
      "text-muted-foreground",
    );
  });

  it("lists every country by name, sorted by that name, with No country last", async () => {
    const { user } = setup();

    await user.click(screen.getByRole("button", { name: /countryLabel/ }));

    const names = optionNames();
    expect(names).toHaveLength(250);
    expect(names[0]).toBe("Afghanistan");
    expect(names.indexOf("Germany")).toBeLessThan(names.indexOf("Ghana"));
    expect(names.indexOf("Netherlands")).toBeGreaterThan(0);
    expect(names.at(-1)).toBe("settings.ProfileInformationCard.countryNone");
  });

  it("keeps its dropdown, portalled out of the card, out of analytics", async () => {
    const { user } = setup();

    await user.click(screen.getByRole("button", { name: /countryLabel/ }));

    expect(
      (await screen.findByRole("option", { name: "Ghana" })).closest(".ph-no-capture"),
    ).toBeInTheDocument();
  });

  it("narrows the list to what is typed", async () => {
    const { user } = setup();

    await user.click(screen.getByRole("button", { name: /countryLabel/ }));
    await user.type(
      screen.getByPlaceholderText("settings.ProfileInformationCard.countrySearch"),
      "ghana",
    );

    expect(optionNames()).toEqual(["Ghana", "settings.ProfileInformationCard.countryNone"]);
  });

  it("lists names that start with the search before names that contain it", async () => {
    const { user } = setup();

    await user.click(screen.getByRole("button", { name: /countryLabel/ }));
    await user.type(
      screen.getByPlaceholderText("settings.ProfileInformationCard.countrySearch"),
      "gha",
    );

    expect(optionNames()).toEqual([
      "Ghana",
      "Afghanistan",
      "settings.ProfileInformationCard.countryNone",
    ]);
  });

  it("re-sorts when the whole search is replaced in one change", async () => {
    const { user } = setup();

    await user.click(screen.getByRole("button", { name: /countryLabel/ }));
    const search = screen.getByPlaceholderText("settings.ProfileInformationCard.countrySearch");
    await user.type(search, "ger");
    await user.tripleClick(search);
    await user.paste("ni");

    expect(search).toHaveValue("ni");
    expect(optionNames().slice(0, 4)).toEqual(["Nicaragua", "Niger", "Nigeria", "Niue"]);
  });

  it("saves the code of the country picked", async () => {
    const { user, onSave } = setup("NL");

    await user.click(screen.getByRole("button", { name: /Netherlands/ }));
    await user.click(screen.getByRole("option", { name: "Ghana" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith("GH"));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("saves null for No country", async () => {
    const { user, onSave } = setup("GH");

    await user.click(screen.getByRole("button", { name: /Ghana/ }));
    await user.click(
      screen.getByRole("option", { name: "settings.ProfileInformationCard.countryNone" }),
    );

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(null));
  });

  it("saves nothing when the current country is picked again", async () => {
    const { user, onSave } = setup("GH");

    await user.click(screen.getByRole("button", { name: /Ghana/ }));
    await user.click(screen.getByRole("option", { name: "Ghana" }));

    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("returns focus to the country line after a pick and after Escape", async () => {
    const { user } = setup("NL");

    await user.click(screen.getByRole("button", { name: /Netherlands/ }));
    await user.click(screen.getByRole("option", { name: "Ghana" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /countryLabel/ })),
    );

    await user.click(screen.getByRole("button", { name: /countryLabel/ }));
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: /countryLabel/ })),
    );
  });

  it("keeps focus on the line through a slow save, and opens nothing until it ends", async () => {
    const user = userEvent.setup();
    render(<SlowSave />);
    const line = () => screen.getByRole("button", { name: /countryLabel/ });

    await user.click(line());
    await user.click(screen.getByRole("option", { name: "Ghana" }));
    await waitFor(() => expect(line()).toHaveFocus());

    await user.click(line());
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    act(() => finishSave());
    await waitFor(() => expect(line()).toHaveTextContent("Ghana"));
    expect(line()).toHaveFocus();
  });

  it("leaves no unhandled rejection when the save fails", async () => {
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
      render(<ProfileCountryField value={null} onSave={onSave} />);

      await user.click(screen.getByRole("button", { name: /countryLabel/ }));
      await user.click(screen.getByRole("option", { name: "Ghana" }));
      expect(onSave).toHaveBeenCalledTimes(1);
      await act(async () => {
        failSave(new Error("x"));
        await Promise.resolve();
      });
      // The picker opening again after the failure means the rejection has been dealt with.
      await user.click(screen.getByRole("button", { name: /countryLabel/ }));

      expect(await screen.findByRole("option", { name: "Ghana" })).toBeInTheDocument();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("shows the country and opens nothing when read-only", () => {
    render(<ProfileCountryField value="GH" onSave={vi.fn()} readOnly />);

    expect(screen.getByText("Ghana")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
