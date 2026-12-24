import type { ResourceCapabilities } from "../authorization/capabilities.schema.ts";
import type { OrganizationRole } from "../organization/organization.schema.ts";

/**
 * The two levels of the backend's resource actions a device uses. The product
 * shows `read` as Can view and `manage` as Can edit.
 */
export type DeviceAccess = "read" | "manage";

export interface DeviceActionRule {
  readonly access: DeviceAccess;
  /** An organization role the caller also needs in the organization that holds the device. */
  readonly orgRoles?: readonly OrganizationRole[];
  /** Where no member of the holding organization has one of `orgRoles`, `access` alone is enough. */
  readonly orgRolesWaivedWhenUnheld?: true;
}

/** The level each device action needs. `read` is Can view and `manage` is Can edit. */
export const DEVICE_ACTION_ACCESS = {
  viewDetails: { access: "read" },
  viewMonitoring: { access: "read" },
  viewFirmwareHistory: { access: "read" },
  viewCalibrationHistory: { access: "read" },
  onboard: { access: "manage" },
  addToGroup: { access: "manage" },
  rename: { access: "manage" },
  retire: { access: "manage" },
  reinstate: { access: "manage" },
  delete: { access: "manage" },
  markBenchReference: { access: "manage" },
  manageCredentials: { access: "manage" },
  calibrate: { access: "manage" },
  approveCalibration: { access: "manage" },
  rejectCalibration: { access: "manage" },
  writeCalibration: { access: "manage" },
  checkUnit: { access: "manage" },
  writeConfiguration: { access: "manage" },
  flashAtBench: { access: "manage" },
  installFirmwareFromPhone: { access: "manage" },
  deliverOverTheAir: { access: "manage", orgRoles: ["owner", "admin"] },
  move: { access: "manage", orgRoles: ["owner", "admin"], orgRolesWaivedWhenUnheld: true },
} as const satisfies Record<string, DeviceActionRule>;

export type DeviceAction = keyof typeof DEVICE_ACTION_ACCESS;

/** The actions whose row needs no organization role, so device access alone decides them. */
export type DeviceActionWithoutOrgRole = {
  [Action in DeviceAction]: (typeof DEVICE_ACTION_ACCESS)[Action] extends { orgRoles: unknown }
    ? never
    : Action;
}[DeviceAction];

/**
 * Whether a caller's device capabilities reach an action's level. Capabilities carry
 * no organization role, so an action whose row needs one cannot be asked here.
 */
export function allowsDeviceAction(
  capabilities: Pick<ResourceCapabilities, "canManage">,
  action: DeviceActionWithoutOrgRole,
): boolean {
  const rule: DeviceActionRule = DEVICE_ACTION_ACCESS[action];

  return rule.access === "read" || capabilities.canManage;
}
