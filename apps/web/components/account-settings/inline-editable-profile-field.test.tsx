import { act, fireEvent, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { BriefcaseBusiness } from "lucide-react";
import { useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { zProfilePosition } from "@repo/api/domains/user/user.schema";
import { Popover, PopoverAnchor, PopoverContent } from "@repo/ui/components/popover";

import { InlineEditableProfileField } from "./inline-editable-profile-field";
import type { FieldSuggestions } from "./inline-editable-profile-field";

function renderField(
  overrides: Partial<React.ComponentProps<typeof InlineEditableProfileField>> = {},
) {
  const onSave = overrides.onSave ?? vi.fn().mockResolvedValue(undefined);
  render(
    <InlineEditableProfileField
      label={overrides.label ?? "Bio"}
      value={overrides.value}
      emptyValue={overrides.emptyValue ?? "Not set"}
      placeholder={overrides.placeholder}
      onSave={onSave}
      isPending={overrides.isPending}
      multiline={overrides.multiline}
      readOnly={overrides.readOnly}
    />,
  );
  return { onSave };
}

describe("InlineEditableProfileField", () => {
  describe("read mode", () => {
    it("shows the label and value, and enters edit mode prefilled on click", async () => {
      const user = userEvent.setup();
      renderField({ label: "Bio", value: "Loves plants" });

      expect(screen.getByText("Bio")).toBeInTheDocument();
      expect(screen.getByText("Loves plants")).toBeInTheDocument();

      await user.click(screen.getByRole("button"));

      expect(screen.getByRole("textbox")).toHaveValue("Loves plants");
    });

    it("shows the empty placeholder text when there is no value", () => {
      renderField({ value: null, emptyValue: "Not set" });

      expect(screen.getByText("Not set")).toBeInTheDocument();
    });

    it("treats a whitespace-only value as empty", () => {
      renderField({ value: "   ", emptyValue: "Not set" });

      expect(screen.getByText("Not set")).toBeInTheDocument();
    });

    it("enters edit mode with an empty input when there is no value", async () => {
      const user = userEvent.setup();
      renderField({ value: null });

      await user.click(screen.getByRole("button"));

      expect(screen.getByRole("textbox")).toHaveValue("");
    });
  });

  describe("saving", () => {
    it("calls onSave with the edited value and leaves edit mode", async () => {
      const user = userEvent.setup();
      const { onSave } = renderField({ value: "old" });

      await user.click(screen.getByRole("button"));
      const input = screen.getByRole("textbox");
      await user.clear(input);
      await user.type(input, "new value");
      await user.click(screen.getByRole("button", { name: "settings.save" }));

      expect(onSave).toHaveBeenCalledWith("new value");
      await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
    });

    it("skips onSave and leaves edit mode when the value is unchanged", async () => {
      const user = userEvent.setup();
      const { onSave } = renderField({ value: "unchanged" });

      await user.click(screen.getByRole("button"));
      await user.click(screen.getByRole("button", { name: "settings.save" }));

      expect(onSave).not.toHaveBeenCalled();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    });

    it("saves on Enter and cancels on Escape", async () => {
      const user = userEvent.setup();
      const { onSave } = renderField({ value: "start" });

      // Escape exits edit mode without saving.
      await user.click(screen.getByRole("button"));
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(onSave).not.toHaveBeenCalled();

      // Enter saves the edited value.
      await user.click(screen.getByRole("button"));
      const input = screen.getByRole("textbox");
      await user.clear(input);
      await user.type(input, "edited");
      await user.keyboard("{Enter}");

      await waitFor(() => expect(onSave).toHaveBeenCalledWith("edited"));
    });

    it("neither saves nor closes on an Enter or Escape that belongs to an input method", async () => {
      const user = userEvent.setup();
      const { onSave } = renderField({ value: "start" });

      await user.click(screen.getByRole("button"));
      const input = screen.getByRole("textbox");
      await user.clear(input);
      await user.type(input, "かな");
      fireEvent.keyDown(input, { key: "Enter", isComposing: true });
      fireEvent.keyDown(input, { key: "Escape", isComposing: true });

      expect(onSave).not.toHaveBeenCalled();
      expect(screen.getByRole("textbox")).toHaveValue("かな");
    });
  });

  describe("cancelling", () => {
    it("exits edit mode when Cancel is clicked", async () => {
      const user = userEvent.setup();
      const { onSave } = renderField({ value: "keep" });

      await user.click(screen.getByRole("button"));
      await user.click(screen.getByRole("button", { name: "settings.cancel" }));

      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(onSave).not.toHaveBeenCalled();
    });

    it("cancels when focus leaves the field to an unrelated element", async () => {
      const user = userEvent.setup();
      renderField({ value: "keep" });

      await user.click(screen.getByRole("button"));
      // onBlur lives on the wrapping div; focusout bubbles up from the input.
      // Blur to an element that is not an edit action collapses the field.
      fireEvent.blur(screen.getByRole("textbox"), { relatedTarget: document.body });

      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    });

    it("stays open when focus moves to its own save button", async () => {
      const user = userEvent.setup();
      renderField({ value: "keep" });

      await user.click(screen.getByRole("button"));
      const saveButton = screen.getByRole("button", { name: "settings.save" });

      // Focus moving to the editor's own save button must not collapse the field.
      fireEvent.blur(screen.getByRole("textbox"), { relatedTarget: saveButton });

      // Still editing — the textbox remains.
      expect(screen.getByRole("textbox")).toBeInTheDocument();
    });
  });

  describe("variants", () => {
    it("renders a textarea when multiline and saves its edited value", async () => {
      const user = userEvent.setup();
      const { onSave } = renderField({ value: "long text", multiline: true });

      await user.click(screen.getByRole("button"));

      const textarea = screen.getByRole("textbox");
      expect(textarea.tagName).toBe("TEXTAREA");

      await user.clear(textarea);
      await user.type(textarea, "updated bio");
      await user.click(screen.getByRole("button", { name: "settings.save" }));

      await waitFor(() => expect(onSave).toHaveBeenCalledWith("updated bio"));
    });

    it("shows a multiline value's paragraphs, and saves nothing when reopened unchanged", async () => {
      const user = userEvent.setup();
      const bio = "First paragraph.\r\n\r\nSecond paragraph.";
      const { onSave } = renderField({ value: bio, multiline: true });

      const shown = screen.getByText(/First paragraph\./);
      expect(shown).toHaveClass("whitespace-pre-line");
      expect(shown.textContent).toBe(bio);

      await user.click(screen.getByRole("button"));
      await user.click(screen.getByRole("button", { name: "settings.save" }));

      await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
      expect(onSave).not.toHaveBeenCalled();
    });

    it("disables the inputs and actions while pending", async () => {
      const user = userEvent.setup();
      renderField({ value: "x", isPending: true });

      await user.click(screen.getByRole("button"));

      expect(screen.getByRole("textbox")).toBeDisabled();
      expect(screen.getByRole("button", { name: "settings.save" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "settings.cancel" })).toBeDisabled();
    });
  });
  describe("a save that fails", () => {
    it("stays open with what was typed and leaves no unhandled rejection", async () => {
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
        renderField({ value: "old", onSave });

        await user.click(screen.getByRole("button"));
        const input = screen.getByRole("textbox");
        await user.clear(input);
        await user.type(input, "typed{Enter}");
        expect(onSave).toHaveBeenCalledTimes(1);
        await act(async () => {
          failSave(new Error("offline"));
          await Promise.resolve();
        });
        // A keystroke rendered after the failure means the rejection has been dealt with.
        await user.type(screen.getByRole("textbox"), "!");

        expect(screen.getByRole("textbox")).toHaveValue("typed!");
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off("unhandledRejection", unhandled);
      }
    });
  });

  describe("focus", () => {
    it("returns to the field after a save and after a cancel", async () => {
      const user = userEvent.setup();
      renderField({ value: "start" });

      await user.click(screen.getByRole("button"));
      await user.keyboard("{Escape}");
      expect(document.activeElement).toBe(screen.getByRole("button"));

      await user.click(screen.getByRole("button"));
      await user.type(screen.getByRole("textbox"), " more{Enter}");
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button")));
    });
  });

  describe("read only", () => {
    it("shows the value and opens no editor", () => {
      renderField({ value: "Loves plants", readOnly: true });

      expect(screen.getByText("Loves plants")).toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });
  });
});

describe("InlineEditableProfileField with an icon and a schema", () => {
  function setup(value: string | null = "Lab manager") {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <InlineEditableProfileField
        icon={BriefcaseBusiness}
        label="Position"
        value={value}
        emptyValue="Add your position"
        schema={zProfilePosition}
        maxLength={120}
        onSave={onSave}
        emphasized
      />,
    );
    return { onSave, user: userEvent.setup() };
  }

  const openEditor = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    await user.click(screen.getByRole("button", { name }));
    return screen.getByLabelText("Position");
  };

  it("shows the value after a hidden name, at medium weight", () => {
    setup();

    expect(screen.getByRole("button", { name: "Position: Lab manager" })).toBeInTheDocument();
    expect(screen.getByText("Lab manager")).toHaveClass("font-medium");
  });

  it("shows the empty prompt in muted text when there is no value", () => {
    setup(null);

    expect(screen.getByText("Add your position")).toHaveClass("text-muted-foreground");
  });

  it("opens an input holding the value", async () => {
    const { user } = setup();

    const input = await openEditor(user, /Lab manager/);

    expect(input).toHaveValue("Lab manager");
    expect(input).toHaveFocus();
  });

  it("saves the trimmed value on Enter", async () => {
    const { user, onSave } = setup();

    const input = await openEditor(user, /Lab manager/);
    await user.clear(input);
    await user.type(input, "  PhD candidate  {Enter}");

    await waitFor(() => expect(onSave).toHaveBeenCalledWith("PhD candidate"));
    expect(screen.queryByLabelText("Position")).not.toBeInTheDocument();
  });

  it("saves null when the value is cleared", async () => {
    const { user, onSave } = setup();

    const input = await openEditor(user, /Lab manager/);
    await user.clear(input);
    await user.click(screen.getByRole("button", { name: "settings.save" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledWith(null));
  });

  it("cancels on Escape without saving", async () => {
    const { user, onSave } = setup();

    const input = await openEditor(user, /Lab manager/);
    await user.type(input, " changed{Escape}");

    expect(screen.getByRole("button", { name: "Position: Lab manager" })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("cancels when focus leaves the field", async () => {
    const { user, onSave } = setup();

    const input = await openEditor(user, /Lab manager/);
    await user.type(input, " changed");
    await user.tab();
    await user.tab();
    await user.tab();

    expect(screen.queryByLabelText("Position")).not.toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("refuses a value over the limit with both numbers and saves nothing", async () => {
    const { user, onSave } = setup(null);

    const input = await openEditor(user, /Add your position/);
    await user.click(input);
    await user.paste("a".repeat(121));
    await user.keyboard("{Enter}");

    expect(
      await screen.findByText("settings.ProfileInformationCard.tooLong:120:121"),
    ).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(onSave).not.toHaveBeenCalled();
  });

  describe("moving focus inside the editor", () => {
    const tick = () => screen.getByRole("button", { name: "settings.save" });

    it("stays open with the text when it is clicked into after a too-long value and the tick", async () => {
      const { user, onSave } = setup(null);
      await openEditor(user, /Add your position/);
      await user.paste("a".repeat(121));

      await user.click(tick());
      await screen.findByText("settings.ProfileInformationCard.tooLong:120:121");
      await user.click(screen.getByLabelText("Position"));

      expect(screen.getByLabelText("Position")).toHaveValue("a".repeat(121));
      expect(screen.getByLabelText("Position")).toHaveFocus();
      expect(onSave).not.toHaveBeenCalled();
    });

    it("stays open with the text when it is clicked into after a save made with the tick fails", async () => {
      const onSave = vi.fn().mockRejectedValue(new Error("offline"));
      const user = userEvent.setup();
      render(
        <InlineEditableProfileField
          icon={BriefcaseBusiness}
          label="Position"
          value={null}
          emptyValue="Add your position"
          schema={zProfilePosition}
          maxLength={120}
          onSave={onSave}
        />,
      );
      await openEditor(user, /Add your position/);
      await user.paste("Lab manager");

      await user.click(tick());
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      await user.click(screen.getByLabelText("Position"));

      expect(screen.getByLabelText("Position")).toHaveValue("Lab manager");
    });

    it("stays open when Shift+Tab takes focus from the tick back to the text", async () => {
      const { user } = setup(null);
      await openEditor(user, /Add your position/);
      await user.paste("Lab manager");
      await user.tab();
      await user.tab();
      expect(tick()).toHaveFocus();

      await user.tab({ shift: true });
      await user.tab({ shift: true });

      expect(screen.getByLabelText("Position")).toHaveFocus();
      expect(screen.getByLabelText("Position")).toHaveValue("Lab manager");
    });

    it("closes when focus leaves the editor", async () => {
      const { user, onSave } = setup();
      await openEditor(user, /Lab manager/);

      await user.click(document.body);

      expect(screen.queryByLabelText("Position")).not.toBeInTheDocument();
      expect(onSave).not.toHaveBeenCalled();
    });
  });
});

describe("InlineEditableProfileField with suggestions", () => {
  /** A stand-in list: what the field hands it, and buttons for its two actions. */
  function setup(onSave = vi.fn().mockResolvedValue(undefined)) {
    render(
      <InlineEditableProfileField
        icon={BriefcaseBusiness}
        label="Position"
        value="Lab manager"
        emptyValue="Add your position"
        schema={zProfilePosition}
        maxLength={120}
        onSave={onSave}
        suggestions={(editor) => (
          <PopoverContent
            onOpenAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={editor.onEscapeKeyDown}
            onMouseDown={(event) => event.preventDefault()}
          >
            <p>{`Suggested for ${editor.text}${editor.hasTyped ? ", typed" : ""}`}</p>
            <button type="button" onClick={editor.save}>
              keep
            </button>
            <button type="button" onClick={editor.finish}>
              done
            </button>
          </PopoverContent>
        )}
      />,
    );
    return { onSave, user: userEvent.setup() };
  }

  const list = () => screen.queryByRole("dialog");
  const openList = () => screen.getByRole("dialog");
  const box = () => screen.getByLabelText("Position");

  it("opens its list when the person types, handing it the text", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /Lab manager/ }));
    expect(list()).toBeNull();

    await user.type(box(), "s");

    expect(within(openList()).getByText("Suggested for Lab managers, typed")).toBeVisible();
  });

  it("closes the list on the first Escape and the editor on the second", async () => {
    const { user, onSave } = setup();
    await user.click(screen.getByRole("button", { name: /Lab manager/ }));
    await user.type(box(), "s");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(list()).toBeNull());
    expect(box()).toHaveValue("Lab managers");

    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("Position")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("stays open for a press in the list", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /Lab manager/ }));
    await user.type(box(), "s");

    await user.click(screen.getByText("Suggested for Lab managers, typed"));

    expect(box()).toHaveFocus();
    expect(list()).toBeVisible();
  });

  it("saves the typed text when the list asks, and closes onto the line when it finishes", async () => {
    const { user, onSave } = setup();
    await user.click(screen.getByRole("button", { name: /Lab manager/ }));
    await user.type(box(), "s");

    await user.click(screen.getByRole("button", { name: "keep" }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith("Lab managers"));
    await waitFor(() => expect(screen.queryByLabelText("Position")).toBeNull());

    await user.click(screen.getByRole("button", { name: /Lab manager/ }));
    await user.type(box(), "s");
    await user.click(screen.getByRole("button", { name: "done" }));

    expect(screen.queryByLabelText("Position")).toBeNull();
    expect(screen.getByRole("button", { name: /Lab manager/ })).toHaveFocus();
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("makes the box a combobox that says whether its list is open", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /Lab manager/ }));

    expect(screen.getByRole("combobox", { name: "Position" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(box()).toHaveAttribute("aria-autocomplete", "list");
    await user.type(box(), "s");
    expect(box()).toHaveAttribute("aria-expanded", "true");
  });

  it("opens the list again with Arrow Down while the box holds text", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /Lab manager/ }));
    await user.type(box(), "s");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(list()).toBeNull());

    await user.keyboard("{ArrowDown}");

    expect(openList()).toBeVisible();
    expect(box()).toHaveFocus();
  });

  describe("connected to the box", () => {
    /** A list that takes Enter, and names a list and a row for the box. */
    function Connected({ editor, heard }: { editor: FieldSuggestions; heard: string[] }) {
      const { setBox } = editor;
      useEffect(() => {
        setBox({
          onKeyDown: (event) => {
            heard.push(event.key);
            if (event.key === "Enter") event.preventDefault();
          },
          controls: "the-list",
          activeDescendant: "the-row",
        });
        return () => setBox(null);
      }, [setBox, heard]);
      return (
        <PopoverContent onOpenAutoFocus={(event) => event.preventDefault()}>
          <p>list</p>
        </PopoverContent>
      );
    }

    function connect() {
      const heard: string[] = [];
      const onSave = vi.fn().mockResolvedValue(undefined);
      render(
        <InlineEditableProfileField
          label="Affiliation"
          value="KNUST"
          emptyValue="Add your affiliation"
          onSave={onSave}
          suggestions={(editor) => <Connected editor={editor} heard={heard} />}
        />,
      );
      return { heard, onSave, user: userEvent.setup() };
    }

    it("hears the box's keys first while the list is open, and a key it takes the field leaves", async () => {
      const { heard, onSave, user } = connect();
      await user.click(screen.getByRole("button", { name: /KNUST/ }));
      await user.type(screen.getByRole("combobox"), "s");

      await user.keyboard("{ArrowDown}{Enter}");

      // The "s" that opened the list came before it was open.
      expect(heard).toEqual(["ArrowDown", "Enter"]);
      expect(onSave).not.toHaveBeenCalled();
      expect(screen.getByRole("combobox")).toHaveValue("KNUSTs");
    });

    it("points the box at the list and its row only while the list is open", async () => {
      const { heard, user } = connect();
      await user.click(screen.getByRole("button", { name: /KNUST/ }));
      const combobox = screen.getByRole("combobox");
      expect(combobox).not.toHaveAttribute("aria-controls");
      expect(combobox).not.toHaveAttribute("aria-activedescendant");

      await user.type(combobox, "s");

      expect(combobox).toHaveAttribute("aria-controls", "the-list");
      expect(combobox).toHaveAttribute("aria-activedescendant", "the-row");
      await user.keyboard("{Escape}");
      await waitFor(() => expect(list()).toBeNull());
      expect(combobox).not.toHaveAttribute("aria-activedescendant");
      heard.length = 0;
      await user.keyboard("{Enter}");
      expect(heard).toEqual([]);
    });

    it("hears nothing an input method is composing", async () => {
      const { heard, user } = connect();
      await user.click(screen.getByRole("button", { name: /KNUST/ }));
      await user.type(screen.getByRole("combobox"), "s");
      heard.length = 0;

      fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter", isComposing: true });

      expect(heard).toEqual([]);
    });
  });

  it("opens no list for text longer than it holds, and opens it again once the text fits", async () => {
    const { user } = setup();
    await user.click(screen.getByRole("button", { name: /Lab manager/ }));
    await user.clear(box());

    await user.paste("x".repeat(121));
    expect(list()).toBeNull();
    expect(box()).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{ArrowDown}");
    expect(list()).toBeNull();

    await user.keyboard("{Backspace}");
    expect(openList()).toBeVisible();
  });

  it("has no list without the prop", async () => {
    const user = userEvent.setup();
    renderField({ value: "Loves plants" });

    await user.click(screen.getByRole("button"));
    await user.type(screen.getByRole("textbox"), "s");
    await user.keyboard("{ArrowDown}");

    expect(list()).toBeNull();
    for (const attribute of ["role", "aria-expanded", "aria-autocomplete", "aria-controls"]) {
      expect(screen.getByRole("textbox")).not.toHaveAttribute(attribute);
    }
  });
});

describe("InlineEditableProfileField when a save fails while its box is off", () => {
  /** A page's save: pending until the test lets it fail. */
  function Page({ multiline }: { multiline: boolean }) {
    const [isPending, setIsPending] = useState(false);
    const onSave = () => {
      setIsPending(true);
      return new Promise<void>((_, reject) => {
        failSave = () => {
          setIsPending(false);
          reject(new Error("offline"));
        };
      });
    };
    return (
      <InlineEditableProfileField
        label="Bio"
        value="old"
        emptyValue="Not set"
        onSave={onSave}
        isPending={isPending}
        multiline={multiline}
      />
    );
  }
  let failSave = () => undefined as void;

  it.each([
    ["a single-line field", false],
    ["a multi-line field", true],
  ])("keeps %s open with the text, and focuses the box again", async (_, multiline) => {
    const user = userEvent.setup();
    render(<Page multiline={multiline} />);
    await user.click(screen.getByRole("button"));
    await user.clear(screen.getByRole("textbox"));
    await user.type(screen.getByRole("textbox"), "typed");
    await user.click(screen.getByRole("button", { name: "settings.save" }));
    await waitFor(() => expect(screen.getByRole("textbox")).toBeDisabled());

    // A browser takes focus from a box that is turned off; here it goes somewhere outside.
    const elsewhere = document.body.appendChild(document.createElement("button"));
    act(() => elsewhere.focus());
    elsewhere.remove();
    expect(screen.getByRole("textbox")).not.toHaveFocus();
    await act(async () => {
      failSave();
      await Promise.resolve();
    });

    await waitFor(() => expect(screen.getByRole("textbox")).toBeEnabled());
    expect(screen.getByRole("textbox")).toHaveValue("typed");
    expect(screen.getByRole("textbox")).toHaveFocus();
  });
});

describe("InlineEditableProfileField line with an adornment", () => {
  const field = (adornment?: React.ReactNode) => (
    <InlineEditableProfileField
      label="Affiliation"
      value="KNUST"
      emptyValue="Not set"
      onSave={vi.fn()}
      adornment={adornment}
    />
  );

  it("is the line alone when no adornment is passed", () => {
    const { container } = render(field());

    expect(container.firstElementChild).toBe(screen.getByRole("button"));
  });

  it("keeps the focused line, the same element, when an adornment arrives in its place", () => {
    const { rerender } = render(field(null));
    const opener = screen.getByRole("button");
    act(() => opener.focus());

    rerender(field(<a href="https://ror.org/00cb23x68">ROR</a>));

    expect(screen.getByRole("link", { name: "ROR" })).toBeVisible();
    expect(screen.getByRole("button")).toBe(opener);
    expect(opener).toHaveFocus();
  });
});

describe("InlineEditableProfileField with suggestions, when a save is refused or a newer layer is on top", () => {
  // Refuses an exclamation mark, which a list can be open for, unlike text over the limit.
  const zNoShouting = z
    .string()
    .nullable()
    .refine((text) => !text?.includes("!"));

  /** A list, and in its place a later layer as a toast puts over the page. */
  function Page({ notice = false }: { notice?: boolean }) {
    return (
      <>
        <InlineEditableProfileField
          label="Affiliation"
          value="KNUST"
          emptyValue="Add your affiliation"
          schema={zNoShouting}
          maxLength={200}
          onSave={vi.fn().mockResolvedValue(undefined)}
          suggestions={(editor) => (
            <PopoverContent
              onOpenAutoFocus={(event) => event.preventDefault()}
              onEscapeKeyDown={editor.onEscapeKeyDown}
              onMouseDown={(event) => event.preventDefault()}
            >
              <button type="button" onClick={editor.save}>
                keep
              </button>
            </PopoverContent>
          )}
        />
        <Popover open={notice}>
          <PopoverAnchor />
          <PopoverContent onOpenAutoFocus={(event) => event.preventDefault()}>
            notice
          </PopoverContent>
        </Popover>
      </>
    );
  }

  const box = () => screen.getByRole("combobox");

  it.each([
    ["Enter", true, (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Enter}")],
    [
      "the list's own save",
      true,
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole("button", { name: "keep" })),
    ],
    [
      "the tick",
      false,
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole("button", { name: "settings.save" })),
    ],
  ])(
    "closes the list when the field refuses a save through %s, keeping the text",
    async (_, keepsFocus, saveWith) => {
      const user = userEvent.setup();
      render(<Page />);
      await user.click(screen.getByRole("button", { name: /KNUST/ }));
      await user.type(box(), "!");
      expect(screen.getByRole("button", { name: "keep" })).toBeVisible();

      await saveWith(user);

      await waitFor(() => expect(screen.queryByRole("button", { name: "keep" })).toBeNull());
      expect(box()).toHaveValue("KNUST!");
      expect(box()).toHaveAttribute("aria-invalid", "true");
      // A click on the tick takes the focus, as on any button.
      if (keepsFocus) expect(box()).toHaveFocus();
    },
  );

  it("closes the list on the first Escape and the editor on the second, with a newer layer on top", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Page />);
    await user.click(screen.getByRole("button", { name: /KNUST/ }));
    await user.type(box(), " Kumasi");
    expect(screen.getByRole("button", { name: "keep" })).toBeVisible();
    rerender(<Page notice />);
    expect(screen.getByText("notice")).toBeVisible();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("button", { name: "keep" })).toBeNull());
    expect(box()).toHaveValue("KNUST Kumasi");
    expect(box()).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});
