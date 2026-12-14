import { describe, expect, it } from "vitest";

import { allowsDeviceAction, DEVICE_ACTION_ACCESS } from "./device-actions.ts";
import type { DeviceAccess } from "./device-actions.ts";

function actionsAt(access: DeviceAccess): string[] {
  return Object.entries(DEVICE_ACTION_ACCESS)
    .filter(([, rule]) => rule.access === access)
    .map(([action]) => action);
}

describe("DEVICE_ACTION_ACCESS", () => {
  it("asks Can view for seeing a device and its history", () => {
    expect(actionsAt("read").sort()).toEqual([
      "viewCalibrationHistory",
      "viewDetails",
      "viewFirmwareHistory",
      "viewMonitoring",
    ]);
  });

  it("asks Can edit for every action that changes a device or a unit", () => {
    expect(actionsAt("manage").sort()).toEqual([
      "approveCalibration",
      "calibrate",
      "checkUnit",
      "delete",
      "deliverOverTheAir",
      "flashAtBench",
      "installFirmwareFromPhone",
      "manageCredentials",
      "move",
      "onboard",
      "reinstate",
      "rejectCalibration",
      "retire",
      "writeCalibration",
      "writeConfiguration",
    ]);
  });

  it("asks for nothing between Can view and Can edit", () => {
    const levels = new Set(Object.values(DEVICE_ACTION_ACCESS).map((rule) => rule.access));

    expect([...levels].sort()).toEqual(["manage", "read"]);
  });

  it("asks an owner or admin of the holding organization to deliver over the air", () => {
    expect(DEVICE_ACTION_ACCESS.deliverOverTheAir).toEqual({
      access: "manage",
      orgRoles: ["owner", "admin"],
    });
  });

  it("asks an owner or admin to move a device, unless the organization has none left", () => {
    expect(DEVICE_ACTION_ACCESS.move).toEqual({
      access: "manage",
      orgRoles: ["owner", "admin"],
      orgRolesWaivedWhenUnheld: true,
    });
  });

  it("shows a viewer every read action and no manage action", () => {
    const viewer = { canManage: false };

    expect(allowsDeviceAction(viewer, "viewCalibrationHistory")).toBe(true);
    expect(allowsDeviceAction(viewer, "calibrate")).toBe(false);
    expect(allowsDeviceAction(viewer, "writeCalibration")).toBe(false);
  });

  it("shows an editor every action", () => {
    const editor = { canManage: true };

    expect(allowsDeviceAction(editor, "viewCalibrationHistory")).toBe(true);
    expect(allowsDeviceAction(editor, "calibrate")).toBe(true);
  });
});
