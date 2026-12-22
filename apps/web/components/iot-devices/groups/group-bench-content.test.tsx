import { useIotGroupConnections } from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import type {
  BenchLink,
  BenchMembership,
  BenchReconnectOptions,
  BenchRefusal,
  BenchUnit,
} from "@/hooks/iot/useIotGroupConnections/useIotGroupConnections";
import {
  createDeviceGroupDetail,
  createDeviceGroupMember,
  createIotDevice,
  readOnlyCapabilities,
} from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, waitFor, within } from "@/test/test-utils";
import userEvent from "@testing-library/user-event";
import { useParams } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { contract } from "@repo/api/contract";
import type { IotDeviceGroupMember } from "@repo/api/domains/iot/device-group/iot-device-group.schema";
import { GenericDeviceDriver } from "@repo/iot";
import type { SensorFamily } from "@repo/iot";
import { toast } from "@repo/ui/hooks/use-toast";

import { GroupBenchContent } from "./group-bench-content";

vi.mock("@repo/ui/hooks/use-toast", () => ({ toast: vi.fn() }));

const bench = vi.hoisted(() => ({
  units: new Array<BenchUnit>(),
  isPicking: false,
  pickError: null,
  connect: vi.fn(),
  close: vi.fn(),
  reopen: vi.fn(),
  remove: vi.fn(),
  reconnectKnown:
    vi.fn<(belongs: BenchMembership, options: BenchReconnectOptions) => Promise<number>>(),
}));

vi.mock("@/hooks/iot/useIotGroupConnections/useIotGroupConnections", () => ({
  useIotGroupConnections: vi.fn(() => bench),
}));

const GROUP_ID = "11111111-1111-4111-8111-111111111111";
const ORGANIZATION_ID = "33333333-3333-4333-8333-333333333333";

function unit(
  family: SensorFamily,
  serial: string | undefined,
  link: BenchLink = "usb",
): BenchUnit {
  return {
    id: crypto.randomUUID(),
    link,
    source: { kind: "mock", index: 1, family: "minipar" },
    state: {
      kind: "connected",
      family,
      identity: { family, name: `Unit ${serial ?? "silent"}`, deviceId: serial, raw: {} },
      serial,
      driver: new GenericDeviceDriver(),
    },
  };
}

/** A unit that reported no serial and said why. */
function refused(family: SensorFamily, refusal: BenchRefusal): BenchUnit {
  return {
    id: crypto.randomUUID(),
    link: "usb",
    source: { kind: "mock", index: 1, family: "minipar" },
    state: {
      kind: "connected",
      family,
      identity: { family, raw: {} },
      serial: undefined,
      driver: new GenericDeviceDriver(),
      refusal,
    },
  };
}

function mountGroup(
  members: IotDeviceGroupMember[],
  groupOverrides: Parameters<typeof createDeviceGroupDetail>[0] = {},
) {
  server.mount(contract.iot.getIotDeviceGroup, {
    body: createDeviceGroupDetail({
      id: GROUP_ID,
      organizationId: ORGANIZATION_ID,
      ...groupOverrides,
    }),
  });
  server.mount(contract.iot.listIotDeviceGroupMembers, { body: members });
}

/** A member's row in the Members list. */
async function rowOf(name: string) {
  const list = await screen.findByRole("list", { name: "iot.groups.bench.membersTitle" });
  const row = within(list)
    .getAllByRole("listitem")
    .find((item) => within(item).queryByText(name) !== null);
  if (row === undefined) throw new Error(`${name} is not a member row`);
  return within(row);
}

function unitsCard() {
  return within(screen.getByRole("list", { name: "iot.groups.bench.unitsTitle" }));
}

describe("GroupBenchContent", () => {
  beforeEach(() => {
    vi.mocked(useParams).mockReturnValue({ groupId: GROUP_ID });
    bench.units = [];
    bench.pickError = null;
    bench.connect.mockReset();
    bench.reopen.mockReset();
    bench.remove.mockReset();
    bench.reconnectKnown.mockReset();
  });

  it("lists every member as on this computer or not, saying USB or Bluetooth", async () => {
    mountGroup([
      createDeviceGroupMember({
        name: "PAR 1",
        deviceType: "minipar",
        serialNumber: "a4-cf-12-6b-3e-01",
      }),
      createDeviceGroupMember({ name: "Leaf 1", deviceType: "ambit", serialNumber: "98:3D:01" }),
    ]);
    bench.units = [unit("minipar", "A4:CF:12:6B:3E:01")];

    render(<GroupBenchContent />);

    const par = await rowOf("PAR 1");
    expect(par.getByText("iot.groups.bench.onComputer")).toBeInTheDocument();
    expect(par.getByText("iot.groups.bench.link.usb")).toBeInTheDocument();
    const leaf = await rowOf("Leaf 1");
    expect(leaf.getByText("iot.groups.bench.notOnComputer")).toBeInTheDocument();
    expect(screen.queryByText(/iot\.devices\.connectivity/)).not.toBeInTheDocument();
    expect(screen.getByText("iot.groups.bench.unitsEmpty")).toBeInTheDocument();
  });

  it("pre-selects a MultispeQ's sole four-byte fit and counts it only once confirmed", async () => {
    mountGroup([
      createDeviceGroupMember({
        name: "MultispeQ 01",
        deviceType: "multispeq",
        serialNumber: "AA:BB:CC:DD:EE:FF",
      }),
    ]);
    bench.units = [unit("multispeq", "aa:bb:cc:dd", "bluetooth")];
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    const member = await rowOf("MultispeQ 01");
    expect(member.getByText("iot.groups.bench.notOnComputer")).toBeInTheDocument();
    expect(unitsCard().getByRole("radio")).toBeChecked();

    await user.click(unitsCard().getByRole("button", { name: "iot.groups.bench.unit.confirm" }));

    const confirmed = await rowOf("MultispeQ 01");
    expect(confirmed.getByText("iot.groups.bench.onComputer")).toBeInTheDocument();
    expect(confirmed.getByText("iot.groups.bench.link.bluetooth")).toBeInTheDocument();
  });

  it("has the operator pick between several members four bytes fit at either end", async () => {
    mountGroup([
      createDeviceGroupMember({
        name: "Starts",
        deviceType: "multispeq",
        serialNumber: "AA:BB:CC:DD:00:01",
      }),
      createDeviceGroupMember({
        name: "Ends",
        deviceType: "multispeq",
        serialNumber: "00:01:AA:BB:CC:DD",
      }),
    ]);
    bench.units = [unit("multispeq", "aabbccdd")];
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await rowOf("Ends");
    const confirm = unitsCard().getByRole("button", { name: "iot.groups.bench.unit.confirm" });
    expect(unitsCard().getAllByRole("radio")).toHaveLength(2);
    expect(confirm).toBeDisabled();

    await user.click(unitsCard().getByRole("radio", { name: /Ends/ }));
    await user.click(confirm);

    expect((await rowOf("Ends")).getByText("iot.groups.bench.onComputer")).toBeInTheDocument();
    expect((await rowOf("Starts")).getByText("iot.groups.bench.notOnComputer")).toBeInTheDocument();
  });

  it("refuses a second unit reporting a serial already connected, on its own row", async () => {
    mountGroup([
      createDeviceGroupMember({
        name: "PAR 1",
        deviceType: "minipar",
        serialNumber: "A4:CF:12:6B:3E:01",
      }),
    ]);
    bench.units = [unit("minipar", "A4:CF:12:6B:3E:01"), unit("minipar", "a4cf126b3e01")];

    render(<GroupBenchContent />);

    expect((await rowOf("PAR 1")).getByText("iot.groups.bench.onComputer")).toBeInTheDocument();
    expect(unitsCard().getAllByRole("listitem")).toHaveLength(1);
    expect(unitsCard().getByRole("alert")).toHaveTextContent("iot.groups.bench.unit.duplicate");
    expect(unitsCard().getByText(/a4cf126b3e01/)).toBeInTheDocument();
  });

  it("says a group with no members has none yet, and still connects units", async () => {
    mountGroup([]);
    bench.units = [unit("generic", undefined)];

    render(<GroupBenchContent />);

    expect(await screen.findByText("iot.groups.bench.membersEmpty")).toBeInTheDocument();
    expect(unitsCard().getByText("iot.groups.bench.unit.noSerial")).toBeInTheDocument();
  });

  it("lists a unit that reports no serial as not matched", async () => {
    mountGroup([createDeviceGroupMember({ name: "Board", deviceType: "generic" })]);
    bench.units = [unit("generic", undefined)];

    render(<GroupBenchContent />);

    expect((await rowOf("Board")).getByText("iot.groups.bench.notOnComputer")).toBeInTheDocument();
    expect(unitsCard().getByText("iot.groups.bench.unit.noSerial")).toBeInTheDocument();
  });

  it("says on its own row why a port would not open", async () => {
    mountGroup([createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" })]);
    const busy: BenchUnit = {
      ...unit("minipar", undefined),
      state: { kind: "failed", reason: "portInUse" },
    };
    const lost: BenchUnit = {
      ...unit("minipar", undefined),
      state: { kind: "failed", reason: "openFailed" },
    };
    bench.units = [busy, lost];

    render(<GroupBenchContent />);

    await rowOf("PAR 1");
    const [busyRow, lostRow] = unitsCard().getAllByRole("alert");
    expect(busyRow).toHaveTextContent(/^iot\.groups\.bench\.unit\.failed\.portInUse$/);
    expect(lostRow).toHaveTextContent(/^iot\.groups\.bench\.unit\.failed\.openFailed$/);
  });

  it("offers Try again and Remove on a failed unit's row", async () => {
    mountGroup([createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" })]);
    const busy: BenchUnit = {
      ...unit("minipar", undefined),
      state: { kind: "failed", reason: "portInUse" },
    };
    bench.units = [busy];
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await rowOf("PAR 1");
    await user.click(unitsCard().getByRole("button", { name: "errors.tryAgain" }));
    await user.click(unitsCard().getByRole("button", { name: "common.remove" }));

    expect(bench.reopen).toHaveBeenCalledWith(busy.id);
    expect(bench.remove).toHaveBeenCalledWith(busy.id);
  });

  it("shows text a unit reported as reported, labeled as coming from the device", async () => {
    mountGroup([createDeviceGroupMember({ name: "Board", deviceType: "generic" })]);
    bench.units = [unit("generic", undefined)];

    render(<GroupBenchContent />);

    expect(await screen.findByText("Unit silent")).toBeInTheDocument();
    expect(unitsCard().getByText("iot.groups.bench.unit.fromDevice")).toBeInTheDocument();
  });

  it("offers Add to group for a unit registered outside the group", async () => {
    mountGroup([]);
    const outside = createIotDevice({
      name: "Leaf 9",
      deviceType: "ambit",
      serialNumber: "98:3D:AE:09",
    });
    server.mount(contract.iot.lookupIotDevice, { body: { device: outside } });
    const add = server.mount(contract.iot.addIotDeviceGroupMembers, { body: [] });
    bench.units = [unit("ambit", "98:3D:AE:09")];
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(
      await screen.findByRole("button", { name: "iot.groups.bench.unit.addToGroup" }),
    );

    await waitFor(() => {
      expect(add.body).toEqual({ deviceIds: [outside.id] });
    });
    expect(add.params.groupId).toBe(GROUP_ID);
  });

  it("says why adding to the group was refused on the row, without the app-wide toast", async () => {
    mountGroup([]);
    server.mount(contract.iot.lookupIotDevice, {
      body: { device: createIotDevice({ deviceType: "ambit", serialNumber: "98:3D:AE:09" }) },
    });
    server.mount(contract.iot.addIotDeviceGroupMembers, {
      status: 403,
      body: {
        defined: false,
        code: "FORBIDDEN",
        status: 403,
        message: "Only devices you manage can be added to a group",
        data: { code: "DEVICE_NOT_MANAGED", details: {} },
      },
    });
    bench.units = [unit("ambit", "98:3D:AE:09")];
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(
      await screen.findByRole("button", { name: "iot.groups.bench.unit.addToGroup" }),
    );

    const refusal = await unitsCard().findByRole("alert");
    expect(refusal).toHaveTextContent("iot.groups.bench.unit.addFailed");
    expect(within(refusal).getByText("errors.reason.DEVICE_NOT_MANAGED")).toBeInTheDocument();
    expect(refusal).not.toHaveTextContent("Only devices you manage");
    expect(toast).not.toHaveBeenCalled();
  });

  it("registers a unit no visible device has into the group's organization and adds it in the same step", async () => {
    mountGroup([]);
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    const created = createIotDevice({ deviceType: "ambit", serialNumber: "98:3D:AE:09" });
    const register = server.mount(contract.iot.registerIotDevice, { body: created });
    const add = server.mount(contract.iot.addIotDeviceGroupMembers, { body: [] });
    bench.units = [unit("ambit", "98:3D:AE:09")];
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.unit.register" }));
    expect(screen.getByPlaceholderText("iot.devices.dialog.serialPlaceholder")).toHaveValue(
      "98:3D:AE:09",
    );
    expect(screen.queryByText("iot.devices.dialog.organizationLabel")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    await waitFor(() => {
      expect(add.body).toEqual({ deviceIds: [created.id] });
    });
    expect(register.body).toMatchObject({
      serialNumber: "98:3D:AE:09",
      deviceType: "ambit",
      organizationId: ORGANIZATION_ID,
    });
    expect(bench.close).not.toHaveBeenCalled();
  });

  it("keeps a unit another organization holds unmatched, with that refusal in the dialog", async () => {
    mountGroup([]);
    server.mount(contract.iot.lookupIotDevice, { body: { device: null } });
    server.mount(contract.iot.registerIotDevice, {
      status: 409,
      body: {
        defined: false,
        code: "CONFLICT",
        status: 409,
        message: "Registered to another organization.",
        data: { code: "SERIAL_IN_OTHER_ORGANIZATION", details: { serialNumber: "98:3D:AE:09" } },
      },
    });
    const add = server.mount(contract.iot.addIotDeviceGroupMembers, { body: [] });
    bench.units = [unit("ambit", "98:3D:AE:09")];
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.unit.register" }));
    await user.click(screen.getByRole("button", { name: "iot.devices.dialog.submit" }));

    expect(
      await screen.findByText("errors.reason.SERIAL_IN_OTHER_ORGANIZATION:98:3D:AE:09"),
    ).toBeInTheDocument();
    expect(add.calls).toHaveLength(0);
  });

  it("offers Bluetooth Low Energy only to a group with generic members", async () => {
    mountGroup([createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" })]);

    const { unmount } = render(<GroupBenchContent />);

    await screen.findByText("PAR 1");
    expect(
      screen.queryByRole("button", { name: "iot.groups.bench.connectBle" }),
    ).not.toBeInTheDocument();
    unmount();

    mountGroup([createDeviceGroupMember({ name: "Board", deviceType: "generic" })]);
    const user = userEvent.setup();
    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.connectBle" }));
    expect(bench.connect).toHaveBeenCalledWith("bluetooth");
  });

  it("opens the browser's serial list on Connect a device", async () => {
    mountGroup([createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" })]);
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.connect" }));
    expect(bench.connect).toHaveBeenCalledWith("serial");
  });

  it("reconnects only units whose family and serial fit a member", async () => {
    mountGroup([
      createDeviceGroupMember({
        name: "PAR 1",
        deviceType: "minipar",
        serialNumber: "A4:CF:12:6B:3E:01",
      }),
      createDeviceGroupMember({
        name: "MultispeQ 01",
        deviceType: "multispeq",
        serialNumber: "AA:BB:CC:DD:EE:FF",
      }),
    ]);
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.reconnect" }));

    const [belongs, options] = bench.reconnectKnown.mock.calls[0];
    expect(options).toEqual({ opensBluetooth: true });
    expect(belongs("minipar", "a4cf126b3e01")).toBe(true);
    expect(belongs("minipar", "A4:CF:12:6B:3E:99")).toBe(false);
    expect(belongs("ambit", "A4:CF:12:6B:3E:01")).toBe(false);
    expect(belongs("multispeq", "ccddeeff")).toBe(true);
    expect(belongs("minipar", undefined)).toBe(false);
  });

  it("says how many allowed ports would not open on Reconnect, and nothing when all did", async () => {
    mountGroup([createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" })]);
    bench.reconnectKnown.mockResolvedValueOnce(0).mockResolvedValueOnce(2);
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    const reconnect = await screen.findByRole("button", { name: "iot.groups.bench.reconnect" });
    await user.click(reconnect);
    await waitFor(() => {
      expect(bench.reconnectKnown).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await user.click(reconnect);

    expect(await screen.findByRole("status")).toHaveTextContent(
      "iot.groups.bench.reconnectUnopened",
    );
    expect(bench.reconnectKnown).toHaveBeenLastCalledWith(expect.any(Function), {
      opensBluetooth: false,
    });
  });

  it("matches an Ambyte to its member by the MAC it reports, and says USB", async () => {
    mountGroup([
      createDeviceGroupMember({
        name: "Gateway 1",
        deviceType: "ambyte",
        serialNumber: "02-ab-cd-ef-01-23",
      }),
    ]);
    bench.units = [unit("ambyte", "02:AB:CD:EF:01:23")];

    render(<GroupBenchContent />);

    const gateway = await rowOf("Gateway 1");
    expect(gateway.getByText("iot.groups.bench.onComputer")).toBeInTheDocument();
    expect(gateway.getByText("iot.groups.bench.link.usb")).toBeInTheDocument();
    expect(screen.getByText("iot.groups.bench.unitsEmpty")).toBeInTheDocument();
  });

  it("refuses a second unit reporting an Ambyte's MAC already connected, on its own row", async () => {
    mountGroup([
      createDeviceGroupMember({
        name: "Gateway 1",
        deviceType: "ambyte",
        serialNumber: "02:AB:CD:EF:01:23",
      }),
    ]);
    bench.units = [unit("ambyte", "02:AB:CD:EF:01:23"), unit("ambyte", "02:ab:cd:ef:01:23")];

    render(<GroupBenchContent />);

    expect((await rowOf("Gateway 1")).getByText("iot.groups.bench.onComputer")).toBeInTheDocument();
    expect(unitsCard().getAllByRole("listitem")).toHaveLength(1);
    expect(unitsCard().getByRole("alert")).toHaveTextContent("iot.groups.bench.unit.duplicate");
    expect(unitsCard().getByText(/02:ab:cd:ef:01:23/)).toBeInTheDocument();
  });

  it("waits for Ambytes to start only in a group with Ambyte members", async () => {
    mountGroup([createDeviceGroupMember({ name: "PAR 1", deviceType: "minipar" })]);

    const { unmount } = render(<GroupBenchContent />);

    await screen.findByText("PAR 1");
    expect(useIotGroupConnections).toHaveBeenLastCalledWith({ waitsForAmbyte: false });
    unmount();

    mountGroup([createDeviceGroupMember({ name: "Gateway 1", deviceType: "ambyte" })]);
    render(<GroupBenchContent />);

    await screen.findByText("Gateway 1");
    expect(useIotGroupConnections).toHaveBeenLastCalledWith({ waitsForAmbyte: true });
  });

  it("says on its row that it waits for the unit to start", async () => {
    mountGroup([createDeviceGroupMember({ name: "Gateway 1", deviceType: "ambyte" })]);
    bench.units = [{ ...unit("ambyte", undefined), state: { kind: "starting", seconds: 45 } }];

    render(<GroupBenchContent />);

    await rowOf("Gateway 1");
    expect(unitsCard().getByText("iot.groups.bench.unit.starting")).toBeInTheDocument();
    expect(unitsCard().queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says why a unit that never showed its prompt is matched to no member", async () => {
    mountGroup([createDeviceGroupMember({ name: "Gateway 1", deviceType: "ambyte" })]);
    bench.units = [refused("generic", { code: "noPrompt", seconds: 45 })];

    render(<GroupBenchContent />);

    expect(
      (await rowOf("Gateway 1")).getByText("iot.groups.bench.notOnComputer"),
    ).toBeInTheDocument();
    expect(unitsCard().getByRole("alert")).toHaveTextContent(
      /^iot\.groups\.bench\.unit\.refused\.noPrompt$/,
    );
    expect(unitsCard().queryByText("iot.groups.bench.unit.noSerial")).not.toBeInTheDocument();
  });

  it("shows what an Ambyte printed when it refused its identity, labeled as coming from the device", async () => {
    mountGroup([createDeviceGroupMember({ name: "Gateway 1", deviceType: "ambyte" })]);
    bench.units = [
      refused("ambyte", { code: "identityUnsupported", unitMessage: "Unrecognized command" }),
    ];

    render(<GroupBenchContent />);

    await rowOf("Gateway 1");
    expect(unitsCard().getByRole("alert")).toHaveTextContent(
      /^iot\.groups\.bench\.unit\.refused\.identityUnsupported$/,
    );
    const printed = unitsCard().getByText("Unrecognized command");
    expect(printed.parentElement).toHaveTextContent(
      "iot.groups.bench.unit.fromDevice Unrecognized command",
    );
  });

  it("offers no Bluetooth to a group of Ambytes, which connect over USB only", async () => {
    mountGroup([createDeviceGroupMember({ name: "Gateway 1", deviceType: "ambyte" })]);
    const user = userEvent.setup();

    render(<GroupBenchContent />);

    await user.click(await screen.findByRole("button", { name: "iot.groups.bench.reconnect" }));
    expect(
      screen.queryByRole("button", { name: "iot.groups.bench.connectBle" }),
    ).not.toBeInTheDocument();
    expect(bench.reconnectKnown).toHaveBeenCalledWith(expect.any(Function), {
      opensBluetooth: false,
    });
  });

  it("sends someone who cannot manage the group back to its overview", async () => {
    mountGroup([], { capabilities: readOnlyCapabilities });

    const { container, router } = render(<GroupBenchContent />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(`/en-US/platform/devices/groups/${GROUP_ID}`);
    });
    expect(container).toBeEmptyDOMElement();
  });
});
