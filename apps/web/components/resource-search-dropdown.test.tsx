import { createMacro, createProtocol } from "@/test/factories";
import type { SpyCall } from "@/test/msw/mount";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { MacroSearchDropdown, ProtocolSearchDropdown } from "./resource-search-dropdown";

describe.each([
  {
    kind: "Macro",
    Dropdown: MacroSearchDropdown,
    endpoint: contract.macros.listMacros,
    rows: [
      createMacro({ name: "Temperature", createdByName: "Ada Lovelace" }),
      createMacro({ name: "Humidity", language: "r", createdByName: "Al Turing" }),
      createMacro({
        name: "Light",
        language: "javascript",
        createdByName: undefined,
        sortOrder: 1,
      }),
    ],
    field: "common.language",
    labels: ["python", "r", "javascript"],
  },
  {
    kind: "Protocol",
    Dropdown: ProtocolSearchDropdown,
    endpoint: contract.protocols.listProtocols,
    rows: [
      createProtocol({ name: "Temperature", family: "minipar", createdByName: "Ada Lovelace" }),
      createProtocol({ name: "Humidity", family: "ambyte", createdByName: "Al Turing" }),
      createProtocol({ name: "Light", createdByName: undefined, sortOrder: 0 }),
    ],
    field: "experiments.family",
    labels: ["MiniPAR", "Ambyte", "MultispeQ"],
  },
])("$kind search", ({ kind, Dropdown, endpoint, rows, field, labels }) => {
  const placeholder = `experiments.search${kind}s`;
  const itemIds = () => screen.getAllByRole("option").map((item) => item.dataset.value);

  it("uses the supplied placeholder and keeps a disabled picker closed", async () => {
    const onSelect = vi.fn();
    render(<Dropdown placeholder="Pick one" disabled onSelect={onSelect} />);
    const trigger = screen.getByRole("combobox", { name: "Pick one" });
    expect(trigger).toBeDisabled();
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("browses ranked rows with details, author credits, links and preferred badges", async () => {
    server.mount(endpoint, { body: rows });
    render(<Dropdown onSelect={vi.fn()} />);
    const trigger = screen.getByRole("combobox", { name: placeholder });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const input = screen.getByPlaceholderText(placeholder);
    expect(input).toHaveAttribute("role", "combobox");
    expect(input.closest("[data-state]")).toHaveClass("w-[var(--radix-popover-trigger-width)]");
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    const items = await screen.findAllByRole("option");
    expect(itemIds()).toEqual(rows.map(({ id }) => id));
    expect(screen.getAllByText(field)).toHaveLength(3);
    expect(screen.getAllByText("experiments.createdBy")).toHaveLength(2);
    expect(screen.getAllByRole("link")).toHaveLength(3);
    items.forEach((item, index) => {
      const row = rows[index];
      expect(within(item).getByText(row.name)).toBeInTheDocument();
      expect(within(item).getByText(labels[index])).toBeInTheDocument();
      if (row.createdByName) expect(within(item).getByText(row.createdByName)).toBeInTheDocument();
      else expect(within(item).queryByText("experiments.createdBy")).toBeNull();
      const link = within(item).getByRole("link");
      expect(link).toHaveAttribute("href", `/en-US/platform/${kind.toLowerCase()}s/${row.id}`);
      expect(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("title", `experiments.see${kind}Details`);
      expect(link).toHaveAttribute("aria-label", `experiments.see${kind}Details`);
    });
    expect(within(items[2]).getByText("common.preferred")).toBeInTheDocument();
    expect(screen.getAllByText("common.preferred")).toHaveLength(1);
  });

  it("keeps the selection visible while searching and passes a full row without re-filtering by name", async () => {
    const request = server.mount(endpoint, {
      body: ({ query }: SpyCall) => (query.search ? [rows[1]] : rows),
    });
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Dropdown value={rows[0].id} onSelect={onSelect} />);
    const trigger = screen.getByRole("combobox");
    await waitFor(() => expect(trigger).toHaveTextContent(rows[0].name));
    expect(trigger).toHaveTextContent(labels[0]);
    expect(trigger).toHaveTextContent("common.byPerson");
    await user.click(trigger);
    await screen.findByRole("option", { name: /Humidity/ });
    expect(itemIds()).toEqual([rows[1].id, rows[2].id]);
    const input = screen.getByPlaceholderText(placeholder);
    await user.type(input, "  Turing  ");
    expect(input).toHaveValue("  Turing  ");
    await waitFor(() => expect(itemIds()).toEqual([rows[1].id]));
    expect(request.calls.at(-1)?.query.search).toBe("Turing");
    expect(trigger).toHaveTextContent(rows[0].name);
    await user.click(screen.getByRole("option"));
    expect(onSelect).toHaveBeenCalledWith(rows[1]);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    expect(screen.getByPlaceholderText(placeholder)).toHaveValue("");
  });

  it("omits a missing author and separator from the selected label", async () => {
    server.mount(endpoint, { body: rows });
    render(<Dropdown value={rows[2].id} onSelect={vi.fn()} />);
    await screen.findByText("Light");
    expect(screen.queryByText(/common\.byPerson|•/)).toBeNull();
  });

  it("closes after an asynchronous selection finishes", async () => {
    server.mount(endpoint, { body: rows });
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const onSelect = vi.fn(() => pending);
    render(<Dropdown onSelect={onSelect} />);
    const trigger = screen.getByRole("combobox");
    await userEvent.click(trigger);
    await userEvent.click(await screen.findByRole("option", { name: /Temperature/ }));
    expect(onSelect).toHaveBeenCalledWith(rows[0]);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    finish();
    await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "false"));
  });

  it("disables all options during an add", async () => {
    server.mount(endpoint, { body: rows });
    const onSelect = vi.fn();
    render(<Dropdown isAdding onSelect={onSelect} />);
    await userEvent.click(screen.getByRole("combobox"));
    const items = await screen.findAllByRole("option");
    expect(items).toHaveLength(3);
    items.forEach((item) => expect(item).toHaveAttribute("aria-disabled", "true"));
    await userEvent.click(items[0]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("distinguishes loading, an empty list and an unsuccessful search", async () => {
    let finish!: () => void;
    const unblock = new Promise<void>((resolve) => {
      finish = resolve;
    });
    server.mount(endpoint, { body: [], unblock });
    render(<Dropdown onSelect={vi.fn()} />);
    await userEvent.click(screen.getByRole("combobox"));
    expect(screen.getByText(`experiments.searching${kind}s`)).toBeInTheDocument();
    finish();
    await screen.findByText(`experiments.no${kind}sAvailable`);
    expect(screen.getByText(`experiments.createFirst${kind}`)).toBeInTheDocument();
    await userEvent.type(screen.getByPlaceholderText(placeholder), "unknown");
    await screen.findByText(`experiments.no${kind}sFound`);
    expect(screen.getByText(`experiments.tryDifferentSearch${kind}s`)).toBeInTheDocument();
  });
});
