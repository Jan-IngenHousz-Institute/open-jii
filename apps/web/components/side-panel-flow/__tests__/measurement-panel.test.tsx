import { createProtocol } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent } from "@/test/test-utils";
import { describe, it, expect, vi } from "vitest";

import { contract } from "@repo/api/contract";

import { MeasurementPanel } from "../measurement-panel";

const protocols = [
  createProtocol({ name: "Protocol Alpha" }),
  createProtocol({ name: "Protocol Beta" }),
  createProtocol({ name: "Humidity Sensor" }),
];

describe("MeasurementPanel", () => {
  it("lists protocols, selects the requested id and clears search", async () => {
    server.mount(contract.protocols.listProtocols, { body: protocols });
    const onChange = vi.fn();
    render(<MeasurementPanel onChange={onChange} />);
    expect(screen.getByText("experiments.measurementPanelTitle")).toBeInTheDocument();

    const user = userEvent.setup();
    const trigger = screen.getByRole("combobox");
    await user.click(trigger);
    const input = screen.getByPlaceholderText("experiments.searchProtocols");
    await screen.findByRole("option", { name: /Protocol Alpha/ });
    expect(screen.getByRole("option", { name: /Humidity Sensor/ })).toBeInTheDocument();
    await user.type(input, "Beta");
    await user.click(await screen.findByRole("option", { name: /Protocol Beta/ }));
    expect(onChange).toHaveBeenCalledWith(protocols[1].id);
    await user.click(trigger);
    expect(screen.getByPlaceholderText("experiments.searchProtocols")).toHaveValue("");
  });

  it("does not open or emit a change when disabled", async () => {
    const onChange = vi.fn();
    render(<MeasurementPanel onChange={onChange} disabled />);
    const trigger = screen.getByRole("combobox");
    expect(trigger).toBeDisabled();
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows an empty state once the server returns no protocols", async () => {
    server.mount(contract.protocols.listProtocols, { body: [] });
    render(<MeasurementPanel onChange={vi.fn()} />);
    await userEvent.click(screen.getByRole("combobox"));
    await screen.findByText("experiments.noProtocolsAvailable");
    expect(screen.queryByRole("option")).toBeNull();
  });
});
