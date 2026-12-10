import { act, fireEvent, render, screen, userEvent, waitFor } from "@/test/test-utils";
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

function setup(
  interests = ["drought tolerance", "cowpea"],
  onSave = vi.fn().mockResolvedValue(undefined),
) {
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
      expect(onSave).toHaveBeenCalledWith(
        ["drought tolerance", "cowpea", "chlorophyll fluorescence"],
        ["drought tolerance", "cowpea"],
      ),
    );
  });

  it("removes an interest with the button named for it", async () => {
    const { user, onSave } = setup();

    await user.click(
      screen.getByRole("button", {
        name: "settings.ProfileInformationCard.removeInterest:drought tolerance",
      }),
    );

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(["cowpea"], ["drought tolerance", "cowpea"]),
    );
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

  it("neither adds nor closes on an Enter or Escape that belongs to an input method", async () => {
    const { user, onSave } = setup();

    await user.click(screen.getByRole("button", { name: ADD }));
    const box = screen.getByLabelText(ADD);
    await user.type(box, "ささげ");
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    fireEvent.keyDown(box, { key: "Escape", isComposing: true });

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByLabelText(ADD)).toHaveValue("ささげ");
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

  it("keeps what was typed after a save refused for a list changed elsewhere, and builds the next add on the stored list", async () => {
    const onSave = vi.fn((_next: string[], _startedFrom: string[]) => Promise.resolve());
    function ChangedElsewhere() {
      const [interests, setInterests] = useState(["cowpea"]);
      return (
        <ResearchInterestsField
          interests={interests}
          onSave={(next, startedFrom) => {
            const result = onSave(next, startedFrom);
            if (onSave.mock.calls.length === 1) {
              // Refused, and the refetch that follows brings the other tab's interest.
              setInterests(["cowpea", "maize"]);
              return Promise.reject(new Error("changed elsewhere"));
            }
            setInterests(next);
            return result;
          }}
        />
      );
    }
    const user = userEvent.setup();
    render(<ChangedElsewhere />);

    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByLabelText(ADD), "rice{Enter}");

    await waitFor(() => expect(screen.getByText("maize")).toBeInTheDocument());
    expect(onSave).toHaveBeenLastCalledWith(["cowpea", "rice"], ["cowpea"]);
    expect(screen.getByLabelText(ADD)).toHaveValue("rice");

    await user.type(screen.getByLabelText(ADD), "{Enter}");

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave).toHaveBeenLastCalledWith(["cowpea", "maize", "rice"], ["cowpea", "maize"]);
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
      expect(onSave).toHaveBeenLastCalledWith(
        ["drought tolerance", "cowpea", "water stress"],
        ["drought tolerance", "cowpea"],
      ),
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
    try {
      let failSave: (error: Error) => void = () => undefined;
      const onSave = vi.fn(
        (_next: string[]) =>
          new Promise<void>((_, reject) => {
            failSave = reject;
          }),
      );
      const fail = () =>
        act(async () => {
          failSave(new Error("offline"));
          await Promise.resolve();
        });
      const user = userEvent.setup();
      render(<ResearchInterestsField interests={["cowpea"]} onSave={onSave} />);

      await user.click(screen.getByRole("button", { name: ADD }));
      await user.type(screen.getByLabelText(ADD), "landraces{Enter}");
      expect(onSave).toHaveBeenCalledTimes(1);
      await fail();
      // A keystroke rendered after the failure means the rejection has been dealt with.
      await user.type(screen.getByLabelText(ADD), "!");
      expect(screen.getByLabelText(ADD)).toHaveValue("landraces!");

      await user.click(removeButton("cowpea"));
      expect(onSave).toHaveBeenCalledTimes(2);
      await fail();
      // The box opening again after the failure means the rejection has been dealt with.
      await user.click(screen.getByRole("button", { name: ADD }));
      expect(screen.getByLabelText(ADD)).toBeInTheDocument();
      expect(screen.getByText("cowpea")).toBeInTheDocument();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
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
});

describe("ResearchInterestsField reordering", () => {
  const P = "settings.ProfileInformationCard";
  const four = ["drought tolerance", "cowpea", "chlorophyll fluorescence", "landraces"];
  const handle = (interest: string) =>
    screen.getByRole("button", { name: `${P}.reorderInterest:${interest}` });
  const order = () =>
    [...document.querySelectorAll<HTMLElement>("li[data-sortable-chip]")].map(
      (item) => item.dataset.sortableChip,
    );

  // dnd-kit's keyboard sensor: space lifts, arrows move, space drops.
  async function lift(user: ReturnType<typeof userEvent.setup>, interest: string) {
    handle(interest).focus();
    await user.keyboard("[Space]");
  }
  async function move(user: ReturnType<typeof userEvent.setup>, interest: string, keys: string[]) {
    await lift(user, interest);
    for (const key of keys) await user.keyboard(`[${key}]`);
    await user.keyboard("[Space]");
  }

  it("saves the new order once when a chip is moved, and shows it", async () => {
    const { onSave, user } = setup(four);

    await move(user, "drought tolerance", ["ArrowRight"]);

    const moved = ["cowpea", "drought tolerance", "chlorophyll fluorescence", "landraces"];
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith(moved, four);
    expect(order()).toEqual(moved);
  });

  it("puts the chips back in the stored order when the save fails", async () => {
    const { onSave, user } = setup(four, vi.fn().mockRejectedValue(new Error("offline")));

    await move(user, "drought tolerance", ["ArrowRight"]);

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(order()).toEqual(four));
  });

  it("starts no second drag while a save is pending", async () => {
    let finish: () => void = () => undefined;
    const onSave = vi.fn(
      (_next: string[]) =>
        new Promise<void>((resolve) => {
          finish = () => resolve();
        }),
    );
    function Pending() {
      const [isPending, setIsPending] = useState(false);
      return (
        <ResearchInterestsField
          interests={four}
          isPending={isPending}
          onSave={(next) => {
            setIsPending(true);
            return onSave(next);
          }}
        />
      );
    }
    const user = userEvent.setup();
    render(<Pending />);

    await move(user, "drought tolerance", ["ArrowRight"]);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await move(user, "chlorophyll fluorescence", ["ArrowLeft"]);

    expect(onSave).toHaveBeenCalledTimes(1);
    act(() => finish());
  });

  it("keeps the remove buttons and Add interest waiting while a chip is lifted", async () => {
    const { onSave, user } = setup(four);

    await lift(user, "drought tolerance");
    await user.keyboard("[ArrowRight]");
    await waitFor(() => expect(order()[1]).toBe("drought tolerance"));
    await user.click(removeButton("cowpea"));

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: ADD })).toBeDisabled();
    await user.keyboard("{Escape}");
  });

  it("hides the add box while a chip is lifted, so Enter there adds nothing", async () => {
    const { onSave, user } = setup(four);
    await user.click(screen.getByRole("button", { name: ADD }));
    await user.type(screen.getByRole("textbox", { name: ADD }), "rice");

    // A press and move on a handle lifts the chip without taking focus from the box.
    fireEvent.mouseDown(handle("cowpea"), { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(document, { clientX: 20, clientY: 10 });
    await waitFor(() => expect(document.querySelector("li.opacity-40")).not.toBeNull());
    await user.keyboard("{Enter}");

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: ADD })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(document.querySelector("li.opacity-40")).toBeNull());
    expect(onSave).not.toHaveBeenCalled();
  });

  it("never starts a drag from a press that moves on a remove button", () => {
    const { onSave } = setup(four);

    fireEvent.mouseDown(removeButton("cowpea"), { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseMove(document, { clientX: 50, clientY: 10 });
    fireEvent.mouseMove(document, { clientX: 170, clientY: 50 });

    expect(document.querySelector("li.opacity-40")).toBeNull();
    expect(order()).toEqual(four);
    fireEvent.mouseUp(document);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows the chips without any control when read-only", () => {
    render(
      <ResearchInterestsField
        interests={four}
        onSave={vi.fn().mockResolvedValue(undefined)}
        readOnly
      />,
    );

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("landraces")).toBeInTheDocument();
  });
});
