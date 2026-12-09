import { act, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { useState } from "react";
import { describe, it, expect, vi } from "vitest";

import { ResearchInterestsField } from "./research-interests-field";

const ADD = "settings.ProfileInformationCard.addInterest";

/** Holds the list the way the page does, so focus can follow a change that lands. */
function Stateful({ initial }: { initial: string[] }) {
  const [interests, setInterests] = useState(initial);
  return (
    <ResearchInterestsField
      interests={interests}
      onSave={(next) => {
        setInterests(next);
        return Promise.resolve();
      }}
    />
  );
}

let finishSave = () => undefined;

/** Holds isPending true until the test finishes the save, as the page's mutation does. */
function SlowSave({ onSave }: { onSave: (interests: string[]) => void }) {
  const [interests, setInterests] = useState(["cowpea"]);
  const [isPending, setIsPending] = useState(false);
  const save = (next: string[]) => {
    onSave(next);
    setIsPending(true);
    return new Promise<void>((resolve) => {
      finishSave = () => {
        setInterests(next);
        setIsPending(false);
        resolve();
      };
    });
  };
  return <ResearchInterestsField interests={interests} onSave={save} isPending={isPending} />;
}

const removeButton = (interest: string) =>
  screen.getByRole("button", {
    name: `settings.ProfileInformationCard.removeInterest:${interest}`,
  });

function setup(interests = ["drought tolerance", "cowpea"]) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<ResearchInterestsField interests={interests} onSave={onSave} />);
  return { onSave, user: userEvent.setup() };
}

describe("ResearchInterestsField", () => {
  it("shows each interest and the counter", () => {
    setup();

    expect(screen.getByText("drought tolerance")).toBeInTheDocument();
    expect(screen.getByText("cowpea")).toBeInTheDocument();
    expect(screen.getByText("settings.ProfileInformationCard.countOfMax:10:2")).toBeInTheDocument();
  });

  it("adds an interest on Enter and saves the whole list", async () => {
    const { user, onSave } = setup();

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), " chlorophyll fluorescence {Enter}");

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        "drought tolerance",
        "cowpea",
        "chlorophyll fluorescence",
      ]),
    );
  });

  it("removes an interest with the button named for it", async () => {
    const { user, onSave } = setup();

    await user.click(
      screen.getByRole("button", {
        name: "settings.ProfileInformationCard.removeInterest:drought tolerance",
      }),
    );

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(["cowpea"]));
  });

  it("refuses an interest already on the list in another case", async () => {
    const { user, onSave } = setup();

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), "Drought Tolerance{Enter}");

    expect(
      await screen.findByText(
        "settings.ProfileInformationCard.interestDuplicate:Drought Tolerance",
      ),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("refuses an interest of 41 characters", async () => {
    const { user, onSave } = setup();

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.click(screen.getByLabelText(ADD));
    await user.paste("a".repeat(41));
    await user.keyboard("{Enter}");

    expect(
      await screen.findByText("settings.ProfileInformationCard.tooLong:40:41"),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("refuses an empty interest", async () => {
    const { user, onSave } = setup();

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), "   {Enter}");

    expect(
      await screen.findByText("settings.ProfileInformationCard.interestEmpty"),
    ).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("closes the input on Escape without saving", async () => {
    const { user, onSave } = setup();

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), "cowpea landraces{Escape}");

    expect(screen.getByRole("button", { name: ADD })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("replaces the add chip with the limit line at ten", () => {
    setup(Array.from({ length: 10 }, (_, i) => `interest ${i}`));

    expect(screen.queryByRole("button", { name: ADD })).not.toBeInTheDocument();
    expect(screen.getByText("settings.ProfileInformationCard.interestsLimit")).toBeInTheDocument();
  });

  it("keeps the box open after an add, so another can be typed straight away", async () => {
    const { user, onSave } = setup();

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), "landraces{Enter}");
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));

    expect(screen.getByLabelText(ADD)).toHaveValue("");
    expect(document.activeElement).toBe(screen.getByLabelText(ADD));
    await user.type(screen.getByLabelText(ADD), "water stress{Enter}");
    await waitFor(() =>
      expect(onSave).toHaveBeenLastCalledWith(["drought tolerance", "cowpea", "water stress"]),
    );
  });

  it("closes the box at the tenth and moves focus to the last chip", async () => {
    const user = userEvent.setup();
    render(<Stateful initial={Array.from({ length: 9 }, (_, i) => `interest ${i}`)} />);

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), "West Africa{Enter}");

    await waitFor(() => expect(screen.queryByLabelText(ADD)).not.toBeInTheDocument());
    expect(document.activeElement).toBe(removeButton("West Africa"));

    // Below the limit again, the closed box comes back as the button, not as an open input.
    await user.click(removeButton("West Africa"));
    expect(await screen.findByRole("button", { name: ADD })).toBeInTheDocument();
    expect(screen.queryByLabelText(ADD)).not.toBeInTheDocument();
  });

  it("returns focus to Add interest on Escape", async () => {
    const { user } = setup();

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.keyboard("{Escape}");

    expect(document.activeElement).toBe(screen.getByRole("button", { name: ADD }));
  });

  it("moves focus to the next chip after a removal, and to Add interest after the last", async () => {
    const user = userEvent.setup();
    render(<Stateful initial={["drought tolerance", "cowpea"]} />);

    await user.click(removeButton("drought tolerance"));
    await waitFor(() => expect(document.activeElement).toBe(removeButton("cowpea")));

    await user.click(removeButton("cowpea"));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: ADD })),
    );
  });

  it("shows Add interest as the dashed button and the remove controls disabled while saving", () => {
    render(
      <ResearchInterestsField
        interests={["cowpea"]}
        onSave={vi.fn().mockResolvedValue(undefined)}
        isPending
      />,
    );

    expect(screen.getByRole("button", { name: ADD })).toHaveClass("border-dashed");
    expect(removeButton("cowpea")).toBeDisabled();
  });

  it("keeps what was typed and leaves no unhandled rejection when the save fails", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const user = userEvent.setup();
    render(
      <ResearchInterestsField
        interests={["cowpea"]}
        onSave={vi.fn().mockRejectedValue(new Error("offline"))}
      />,
    );

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), "landraces{Enter}");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByLabelText(ADD)).toHaveValue("landraces");

    await user.click(removeButton("cowpea"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText("cowpea")).toBeInTheDocument();
    expect(unhandled).not.toHaveBeenCalled();
    process.off("unhandledRejection", unhandled);
  });

  it("sends one save for two Enters during a pending save", async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(<SlowSave onSave={onSave} />);

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), "landraces{Enter}");
    await user.keyboard("{Enter}");

    expect(onSave).toHaveBeenCalledTimes(1);
    act(() => finishSave());
    await waitFor(() => expect(screen.getByText("landraces")).toBeInTheDocument());
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("shows the chips without any control when read-only", () => {
    render(
      <ResearchInterestsField
        interests={["cowpea"]}
        onSave={vi.fn().mockResolvedValue(undefined)}
        readOnly
      />,
    );

    expect(screen.getByText("cowpea")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
