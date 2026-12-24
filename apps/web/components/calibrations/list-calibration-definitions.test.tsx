import {
  ListDepartureProvider,
  useListDeparture,
} from "@/components/navigation/list-departure/list-departure";
import { requestCreate } from "@/components/shortcuts/create-request";
import { createCalibrationDefinition, createCalibrationDefinitionSummary } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor, within } from "@/test/test-utils";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { ListCalibrationDefinitions } from "./list-calibration-definitions";

function rowOf(name: HTMLElement): HTMLElement {
  const row = name.closest("tr");
  if (row === null) {
    throw new Error(`No row for ${name.textContent}`);
  }
  return row;
}

describe("ListCalibrationDefinitions", () => {
  it("lists the procedures with their family and version", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [
        createCalibrationDefinitionSummary({ name: "PAR bench", family: "minipar", version: 3 }),
        createCalibrationDefinitionSummary({ name: "Factory bench", family: "ambit", version: 1 }),
      ],
    });

    render(<ListCalibrationDefinitions />);

    expect(await screen.findByText("PAR bench")).toBeInTheDocument();
    expect(screen.getByText("Factory bench")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(3);
  });

  it("marks a private calibration Private", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [createCalibrationDefinitionSummary({ name: "PAR bench", visibility: "private" })],
    });

    render(<ListCalibrationDefinitions />);

    await screen.findByText("PAR bench");
    expect(screen.getAllByText("resourceVisibility.privateStatus").length).toBeGreaterThan(0);
  });

  // Private is the precedent: a draft that is also private carries both.
  it("marks a draft beside its name, and a private draft as both", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [
        createCalibrationDefinitionSummary({
          name: "Private draft",
          isDraft: true,
          visibility: "private",
        }),
        createCalibrationDefinitionSummary({ name: "Public draft", isDraft: true }),
        createCalibrationDefinitionSummary({ name: "Released bench", isDraft: false }),
      ],
    });

    render(<ListCalibrationDefinitions />);

    const privateDraft = within(rowOf(await screen.findByText("Private draft")));
    expect(privateDraft.getByText("iot.calibration.detail.draftBadge")).toBeInTheDocument();
    expect(privateDraft.getAllByText("resourceVisibility.privateStatus").length).toBeGreaterThan(0);
    expect(
      within(rowOf(screen.getByText("Public draft"))).getByText(
        "iot.calibration.detail.draftBadge",
      ),
    ).toBeInTheDocument();
    expect(
      within(rowOf(screen.getByText("Released bench"))).queryByText(
        "iot.calibration.detail.draftBadge",
      ),
    ).toBeNull();
  });

  it("narrows to one device family", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [
        createCalibrationDefinitionSummary({ name: "PAR bench", family: "minipar" }),
        createCalibrationDefinitionSummary({ name: "Factory bench", family: "ambit" }),
      ],
    });

    render(<ListCalibrationDefinitions />);
    await screen.findByText("PAR bench");

    await userEvent.click(screen.getByRole("button", { name: "common.filter" }));
    await userEvent.click(
      screen.getByRole("option", { name: "iot.calibration.library.columns.family" }),
    );
    await userEvent.click(screen.getByRole("option", { name: "Ambit" }));
    await userEvent.keyboard("{Escape}");

    expect(screen.getByText("Factory bench")).toBeInTheDocument();
    expect(screen.queryByText("PAR bench")).toBeNull();
  });

  it("clears the family filter from the Clear filters button", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [
        createCalibrationDefinitionSummary({ name: "PAR bench", family: "minipar" }),
        createCalibrationDefinitionSummary({ name: "Factory bench", family: "ambit" }),
      ],
    });

    render(<ListCalibrationDefinitions />);
    await screen.findByText("PAR bench");
    expect(screen.queryByRole("button", { name: "common.clearFilters" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "common.filter" }));
    await userEvent.click(
      screen.getByRole("option", { name: "iot.calibration.library.columns.family" }),
    );
    await userEvent.click(screen.getByRole("option", { name: "Ambit" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByText("PAR bench")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "common.clearFilters" }));
    expect(await screen.findByText("PAR bench")).toBeInTheDocument();
    expect(screen.getByText("Factory bench")).toBeInTheDocument();
  });

  it("sorts by name and resets to server order", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [
        createCalibrationDefinitionSummary({ name: "Zebra" }),
        createCalibrationDefinitionSummary({ name: "Alpha" }),
      ],
    });
    render(<ListCalibrationDefinitions />);
    await screen.findByText("Zebra");
    const names = () =>
      within(screen.getByRole("table"))
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(names()).toEqual(["Zebra", "Alpha"]);
    await userEvent.click(
      screen.getByRole("button", {
        name: /iot.calibration.library.columns.name: common.sortUnsorted/,
      }),
    );
    expect(names()).toEqual(["Alpha", "Zebra"]);
    await userEvent.click(screen.getByRole("button", { name: "common.resetSorting" }));
    expect(names()).toEqual(["Zebra", "Alpha"]);
  });

  it("shows the filter empty state and recovers when cleared", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [createCalibrationDefinitionSummary({ name: "PAR bench", family: "minipar" })],
    });
    render(<ListCalibrationDefinitions />);
    await screen.findByText("PAR bench");
    await userEvent.click(screen.getByRole("button", { name: "common.filter" }));
    await userEvent.click(
      screen.getByRole("option", { name: "iot.calibration.library.columns.family" }),
    );
    await userEvent.click(screen.getByRole("option", { name: "Ambit" }));
    await userEvent.keyboard("{Escape}");
    expect(screen.getByText("iot.calibration.library.noFilterMatches")).toBeInTheDocument();
    expect(
      screen.getByRole("group", {
        name: "common.filterChip:iot.calibration.library.columns.family:Ambit",
      }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "common.clearFilters" })[0]);
    expect(await screen.findByText("PAR bench")).toBeInTheDocument();
  });

  // The description is where a procedure says what it is for, so a search reads it too.
  it("narrows by name or description as the operator types", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, {
      body: [
        createCalibrationDefinitionSummary({
          name: "PAR bench",
          description: "A lamp sweep against a reference sensor.",
        }),
        createCalibrationDefinitionSummary({
          name: "Factory bench",
          description: "A dark baseline of six channels.",
        }),
      ],
    });

    render(<ListCalibrationDefinitions />);
    await screen.findByText("PAR bench");

    await userEvent.type(
      screen.getByPlaceholderText("iot.calibration.library.searchPlaceholder"),
      "baseline",
    );

    expect(screen.getByText("Factory bench")).toBeInTheDocument();
    expect(screen.queryByText("PAR bench")).toBeNull();

    await userEvent.type(
      screen.getByPlaceholderText("iot.calibration.library.searchPlaceholder"),
      " of nothing",
    );
    expect(screen.getByText("iot.calibration.library.noMatches")).toBeInTheDocument();
  });

  // Creating one opens it: nothing stands between the author and the page they write it
  // on, and a definition cannot exist without a procedure, script and schema anyway. The
  // action itself sits in the page header and arrives here as an event.
  it("flushes pending list state before opening the newly created calibration", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, { body: [] });
    const created = createCalibrationDefinition({ name: "Untitled calibration" });
    const spy = server.mount(contract.iot.createCalibrationDefinition, {
      status: 201,
      body: created,
    });

    const flush = vi.fn();
    function RegisterPendingListState() {
      const departure = useListDeparture();
      useEffect(() => departure?.register(flush), [departure]);
      return null;
    }
    const { router } = render(
      <ListDepartureProvider>
        <RegisterPendingListState />
        <ListCalibrationDefinitions />
      </ListDepartureProvider>,
    );
    expect(await screen.findByText("iot.calibration.library.empty")).toBeInTheDocument();

    act(() => {
      requestCreate("calibrations", {
        locale: "en-US",
        pathname: "/en-US/platform/calibrations",
        navigate: vi.fn(),
      });
    });

    await waitFor(() => {
      expect(spy.body).toMatchObject({
        name: "Untitled calibration",
        family: "minipar",
        visibility: "private",
      });
    });
    // The starter has to satisfy the contract's required artefacts on its own.
    expect(spy.body).toHaveProperty("captureProcedure");
    expect(spy.body).toHaveProperty("outputSchema");
    await waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/en-US/platform/calibrations/${created.id}`);
    });
    expect(flush).toHaveBeenCalledExactlyOnceWith();
    expect(flush).toHaveBeenCalledBefore(vi.mocked(router.push));
  });

  it("says so when the list could not be read", async () => {
    server.mount(contract.iot.listCalibrationDefinitions, { status: 500 });

    render(<ListCalibrationDefinitions />);

    expect(await screen.findByText("iot.calibration.loadError")).toBeInTheDocument();
  });

  it("opens a procedure from its row", async () => {
    const definition = createCalibrationDefinitionSummary({ name: "PAR bench" });
    server.mount(contract.iot.listCalibrationDefinitions, { body: [definition] });

    render(<ListCalibrationDefinitions />);

    await screen.findByText("PAR bench");
    const link = within(screen.getByRole("table")).getByRole("link", { name: "PAR bench" });
    expect(link).toHaveAttribute("href", `/en-US/platform/calibrations/${definition.id}`);
  });
});
