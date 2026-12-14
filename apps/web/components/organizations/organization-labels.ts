import type {
  OrganizationRole,
  OrganizationType,
} from "@repo/api/domains/organization/organization.schema";
import {
  zOrganizationRole,
  zOrganizationType,
} from "@repo/api/domains/organization/organization.schema";

/**
 * The organization types offered, taken from the contract so a new enum member
 * appears in the pickers without a second list to remember.
 */
export const ORGANIZATION_TYPES: readonly OrganizationType[] = zOrganizationType.options;

export const ORGANIZATION_ROLES: readonly OrganizationRole[] = zOrganizationRole.options;

export function organizationTypeLabelKey(type: OrganizationType): string {
  return `organizations.types.${type}`;
}

export function organizationRoleLabelKey(role: OrganizationRole): string {
  return `organizations.roles.${role}`;
}

/** Treats an unrecognized role in a legacy row as Member, so an unknown value is never displayed as privileged. */
export function asOrganizationRole(role: string): OrganizationRole {
  const parsed = zOrganizationRole.safeParse(role);
  return parsed.success ? parsed.data : "member";
}
