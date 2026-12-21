import { createPickerRow } from "@/test/factories";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { Mail } from "lucide-react";
import { useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { Popover, PopoverAnchor } from "@repo/ui/components/popover";

import { PickerDropdown, PickerExtraRow, pickerOptionId } from "./picker-dropdown";

const idle = { isLoading: false, isError: false, onRetry: vi.fn() };

type ListProps = Omit<ComponentProps<typeof PickerDropdown<string>>, "anchorRef">;

function Harness(props: Partial<ListProps> & { footer?: ReactNode }) {
  const [open, setOpen] = useState(true);
  const anchorRef = useRef<HTMLDivElement>(null);
  return (
    <>
      <button type="button">elsewhere</button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverAnchor asChild>
          <div ref={anchorRef}>
            <input aria-label="box" />
          </div>
        </PopoverAnchor>
        <PickerDropdown<string>
          anchorRef={anchorRef}
          term="kwame"
          status={idle}
          rows={[]}
          onPick={vi.fn()}
          emptyMessage="Nothing found"
          {...props}
        />
      </Popover>
    </>
  );
}

const dropdown = () => screen.getByRole("dialog", { name: "" });
const inDropdown = () => within(dropdown());

const extra = (onClick = vi.fn()) => (
  <PickerExtraRow icon={Mail} title="new@uni.edu" detail="Invite" onClick={onClick} />
);

describe("<PickerDropdown />", () => {
  describe("its shell", () => {
    it("has no separate scrolling part when it has no footer", () => {
      render(<Harness rows={[createPickerRow({ key: "a", label: "KNUST" })]} />);

      expect(dropdown().querySelector("[data-picker-list]")).toBeNull();
      expect(dropdown()).toContainElement(inDropdown().getByRole("button", { name: /KNUST/ }));
    });

    it("keeps the rows in the scrolling part and the footer outside it", () => {
      render(
        <Harness
          rows={[createPickerRow({ key: "a", label: "KNUST" })]}
          footer={<button type="button">typed</button>}
        />,
      );

      const list = dropdown().querySelector("[data-picker-list]");
      expect(list).not.toBeNull();
      expect(list).toContainElement(inDropdown().getByRole("button", { name: /KNUST/ }));
      expect(list).not.toContainElement(inDropdown().getByRole("button", { name: "typed" }));
    });

    it("shows its footer in every state of the list", () => {
      const footer = <button type="button">typed</button>;
      const { rerender } = render(<Harness term="k" footer={footer} />);
      expect(inDropdown().getByRole("button", { name: "typed" })).toBeVisible();

      rerender(<Harness status={{ ...idle, isLoading: true }} footer={footer} />);
      expect(inDropdown().getByRole("button", { name: "typed" })).toBeVisible();

      rerender(<Harness status={{ ...idle, isError: true }} footer={footer} />);
      expect(inDropdown().getByRole("button", { name: "typed" })).toBeVisible();
    });

    it("stays open for a press in its anchor and closes for one elsewhere", async () => {
      const user = userEvent.setup();
      render(<Harness />);

      await user.click(screen.getByRole("textbox", { name: "box" }));
      expect(dropdown()).toBeVisible();

      await user.click(screen.getByRole("button", { name: "elsewhere" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "" })).toBeNull());
    });
  });

  describe("its list", () => {
    it("asks for two characters, unless the list is browsable", () => {
      const { rerender } = render(
        <Harness term=" k " rows={[createPickerRow({ key: "a", label: "KNUST" })]} />,
      );

      expect(inDropdown().getByText("common.searchMinCharacters")).toBeVisible();
      expect(inDropdown().queryByText("KNUST")).toBeNull();

      rerender(
        <Harness term="" browsable rows={[createPickerRow({ key: "a", label: "KNUST" })]} />,
      );
      expect(inDropdown().getByText("KNUST")).toBeVisible();
    });

    it("says it is loading", () => {
      render(<Harness status={{ ...idle, isLoading: true }} />);

      expect(inDropdown().getByText("common.loading")).toBeVisible();
    });

    it("reports a failed search with the caller's line or the stock one, and Try again asks again", async () => {
      const onRetry = vi.fn();
      const { rerender } = render(
        <Harness status={{ ...idle, isError: true, onRetry }} extraRow={extra()} />,
      );

      expect(inDropdown().getByText("common.searchFailed")).toBeVisible();
      expect(inDropdown().queryByRole("button", { name: /new@uni\.edu/ })).toBeNull();
      await userEvent.click(inDropdown().getByRole("button", { name: "errors.tryAgain" }));
      expect(onRetry).toHaveBeenCalledTimes(1);

      rerender(<Harness status={{ ...idle, isError: true, onRetry }} errorMessage="Unreachable" />);
      expect(inDropdown().getByText("Unreachable")).toBeVisible();
    });

    it("says nothing was found, the note, or the viewer's own address in its place", () => {
      const { rerender } = render(<Harness />);
      expect(inDropdown().getByText("Nothing found")).toBeVisible();

      rerender(<Harness note="Already invited" />);
      expect(inDropdown().getByText("Already invited")).toBeVisible();

      rerender(<Harness status={{ ...idle, isOwnAddress: true }} note="Already invited" />);
      expect(inDropdown().getByText("common.ownEmail")).toBeVisible();
    });

    it("lists rows, greys one with its reason, and picks the rest", async () => {
      const onPick = vi.fn();
      render(
        <Harness
          rows={[
            createPickerRow({ key: "a", label: "KNUST" }),
            createPickerRow({
              key: "b",
              label: "Too long",
              unavailableReason: "Too long for openJII",
            }),
          ]}
          onPick={onPick}
        />,
      );

      expect(inDropdown().getByRole("button", { name: /Too long for openJII/ })).toBeDisabled();
      await userEvent.click(inDropdown().getByRole("button", { name: /KNUST/ }));
      expect(onPick).toHaveBeenCalledWith("a");
    });

    it("adds no list role, row ids or highlight unless asked", () => {
      render(<Harness rows={[createPickerRow({ key: "a", label: "KNUST" })]} />);

      expect(
        dropdown().querySelector("[role=listbox], [role=option], [aria-selected], [id]"),
      ).toBeNull();
      expect(inDropdown().getByRole("button", { name: /KNUST/ }).className).not.toMatch(
        /(^|\s)bg-muted(\s|$)/,
      );
    });

    it("makes the rows options of a named list, the highlighted one selected, drawn as hovered and brought into view", () => {
      const rows = [
        createPickerRow({ key: "a", label: "KNUST" }),
        createPickerRow({ key: "b", label: "Kabwe" }),
      ];
      const { rerender } = render(
        <Harness rows={rows} listbox={{ id: "list", label: "Organizations" }} />,
      );

      const list = inDropdown().getByRole("listbox", { name: "Organizations" });
      expect(list).toHaveAttribute("id", "list");
      expect(within(list).getAllByRole("option")).toHaveLength(2);
      expect(within(list).queryByRole("option", { selected: true })).toBeNull();

      rerender(
        <Harness rows={rows} listbox={{ id: "list", label: "Organizations" }} highlightedKey="b" />,
      );

      const option = within(list).getByRole("option", { selected: true });
      expect(option).toHaveAttribute("id", pickerOptionId("list", "b"));
      expect(option).toHaveTextContent("Kabwe");
      expect(option).toHaveClass("bg-muted");
      expect(option.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
      expect(within(list).getByRole("option", { name: /KNUST/ })).not.toHaveClass("bg-muted");
    });

    it("turns every row off while disabled", () => {
      render(<Harness rows={[createPickerRow({ key: "a", label: "KNUST" })]} disabled />);

      expect(inDropdown().getByRole("button", { name: /KNUST/ })).toBeDisabled();
    });

    it("shows the extra row alone with no rows, and under the rows, scrolling with them, otherwise", () => {
      const { rerender } = render(<Harness extraRow={extra()} />);
      expect(inDropdown().getByRole("button", { name: /new@uni\.edu/ })).toBeVisible();
      expect(inDropdown().queryByText("Nothing found")).toBeNull();

      rerender(
        <Harness extraRow={extra()} rows={[createPickerRow({ key: "a", label: "KNUST" })]} />,
      );
      const rows = inDropdown().getByRole("button", { name: /KNUST/ }).parentElement;
      expect(rows).toContainElement(inDropdown().getByRole("button", { name: /new@uni\.edu/ }));
    });

    it("puts the note under the rows when there is no extra row", () => {
      render(
        <Harness note="Already invited" rows={[createPickerRow({ key: "a", label: "KNUST" })]} />,
      );

      expect(inDropdown().getByText("Already invited")).toBeVisible();
    });
  });
});

describe("<PickerExtraRow />", () => {
  it("shows its title and second line, keeps the focus where it was, and can be turned off", async () => {
    const onClick = vi.fn();
    const { container, rerender } = render(extra(onClick));
    const row = within(container).getByRole("button", { name: /new@uni\.edu/ });

    expect(row).toHaveTextContent("Invite");
    expect(row).toBeEnabled();
    await userEvent.click(row);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(row).not.toHaveFocus();

    rerender(
      <PickerExtraRow icon={Mail} title="new@uni.edu" detail="Invite" onClick={onClick} disabled />,
    );
    expect(within(container).getByRole("button", { name: /new@uni\.edu/ })).toBeDisabled();
  });
});
