import { expect } from "../fixtures.ts";
import { AmbyteConsole } from "../serial-bench/ambyte-console.ts";
import { test } from "../serial-bench/bench-fixture.ts";
import { BenchModel } from "../serial-bench/bench-model.ts";
import type { MiniParTruth } from "../serial-bench/bench-model.ts";
import { DeviceGroupApi } from "../serial-bench/device-group-api.ts";
import { GroupBenchPage } from "../serial-bench/group-bench-page.ts";
import { MiniParConsole } from "../serial-bench/minipar-console.ts";
import { MultispeqConsole } from "../serial-bench/multispeq-console.ts";

test.skip(process.env.E2E_CALIBRATION !== "1", "Serial bench specs run when E2E_CALIBRATION=1");
test.use({ video: "on" });
test.setTimeout(120_000);

const TRUTH: Omit<MiniParTruth, "mac"> = {
  slope: 1,
  intercept: 0,
  channelCoefficients: [0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001],
};

/** Random bytes as the firmware prints them, upper case and colon separated. */
function hexBytes(count: number): string[] {
  return Array.from({ length: count }, () =>
    Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase(),
  );
}

/** A locally administered MAC, so it is never a real unit's, and new on every run. */
function benchMac(): string {
  return ["02", ...hexBytes(5)].join(":");
}

test("connects a group's units, registers one on the spot and confirms a MultispeQ by its four bytes", async ({
  page,
  serialBench,
}) => {
  const run = Date.now().toString(36);
  const matchedMac = benchMac();
  const newMac = benchMac();
  const addressPart = hexBytes(4);
  const multispeqAddress = [...addressPart, ...hexBytes(2)].join(":");
  const api = new DeviceGroupApi(page.request);
  const parName = `Bench PAR ${run}`;
  const multispeqName = `Bench MultispeQ ${run}`;
  const newName = `Bench PAR new ${run}`;

  const parId = await api.register({
    serialNumber: matchedMac,
    deviceType: "minipar",
    name: parName,
  });
  const multispeqId = await api.register({
    serialNumber: multispeqAddress,
    deviceType: "multispeq",
    name: multispeqName,
  });
  const groupId = await api.createGroup(`Bench group ${run}`, [parId, multispeqId]);

  const model = new BenchModel(2486);
  serialBench.plug(
    new MiniParConsole("par-matched", model.miniParSensor({ ...TRUTH, mac: matchedMac })),
  );
  serialBench.plug(new MiniParConsole("par-new", model.miniParSensor({ ...TRUTH, mac: newMac })));
  serialBench.plug(
    new MultispeqConsole("multispeq", model.ledPanel(new Map()), {
      deviceId: Number.parseInt(addressPart.join(""), 16),
      batteryPercent: 80,
    }),
  );
  const bench = new GroupBenchPage(page);

  await bench.open(groupId);
  await bench.expectNotOnComputer(parName);
  await bench.expectNotOnComputer(multispeqName);

  await bench.connect(serialBench, "par-matched");
  await bench.expectOnComputer(parName, "USB");

  await bench.connect(serialBench, "multispeq");
  const fourBytes = bench.unit(addressPart.join(":").toLowerCase());
  await expect(fourBytes.getByRole("radio", { name: new RegExp(multispeqName) })).toBeChecked({
    timeout: 15_000,
  });
  await bench.expectNotOnComputer(multispeqName);
  await fourBytes.getByRole("button", { name: "Confirm" }).click();
  await bench.expectOnComputer(multispeqName, "USB");

  await bench.connect(serialBench, "par-new");
  const unregistered = bench.unit(newMac);
  await expect(
    unregistered.getByText(`No device you can see has the serial ${newMac}.`),
  ).toBeVisible({ timeout: 15_000 });
  await unregistered.getByRole("button", { name: "Register to this group" }).click();
  const dialog = page.getByRole("dialog", { name: "Register device" });
  await expect(dialog.getByLabel("Serial number")).toHaveValue(newMac);
  await dialog.getByLabel("Name (optional)").fill(newName);
  await dialog.getByRole("button", { name: "Register", exact: true }).click();

  await bench.expectOnComputer(newName, "USB");
  await bench.expectOnComputer(parName, "USB");
  await bench.expectOnComputer(multispeqName, "USB");
  await expect(page.getByText("Every unit on this computer is matched to a member.")).toBeVisible();

  const members = await api.members(groupId);
  expect(members.map((member) => member.serialNumber)).toHaveLength(3);
  expect(members.map((member) => member.serialNumber)).toEqual(
    expect.arrayContaining([matchedMac, multispeqAddress, newMac]),
  );
});

test("connects an Ambyte member over USB by the MAC its identity reports", async ({
  page,
  serialBench,
}) => {
  const run = Date.now().toString(36);
  const mac = benchMac();
  const api = new DeviceGroupApi(page.request);
  const gatewayName = `Bench Ambyte ${run}`;

  const gatewayId = await api.register({
    serialNumber: mac,
    deviceType: "ambyte",
    name: gatewayName,
  });
  const groupId = await api.createGroup(`Bench Ambyte group ${run}`, [gatewayId]);

  serialBench.plug(
    new AmbyteConsole("ambyte", {
      mac,
      store: hexBytes(8).join("").toLowerCase(),
      rtcEpoch: Math.floor(Date.now() / 1000),
    }),
  );
  const bench = new GroupBenchPage(page);

  await bench.open(groupId);
  await bench.expectNotOnComputer(gatewayName);
  await expect(page.getByRole("button", { name: "Connect over Bluetooth Low Energy" })).toHaveCount(
    0,
  );

  await bench.connect(serialBench, "ambyte");
  await bench.expectOnComputer(gatewayName, "USB");
  await expect(page.getByText("Every unit on this computer is matched to a member.")).toBeVisible();
  expect(serialBench.written("ambyte")).toContain("identity\r\n");
});
