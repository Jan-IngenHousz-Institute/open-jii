import type { OpenjiiOrganizationRole } from "../../../identity/core/models/openjii-organization-role.ts";

// Runtime brands stay private to the membership adapter and scope minter.
declare const proofBrand: unique symbol;
export interface SeedMembershipProof {
  readonly [proofBrand]: true;
  readonly organizationId: string;
  readonly subject: string;
  readonly role: OpenjiiOrganizationRole;
  readonly checkedAt: number;
}

export interface SeedOrganizationGrant {
  readonly proof: SeedMembershipProof;
  readonly userId: string;
  readonly sessionId: string;
  readonly accountId: string;
}

declare const scopeBrand: unique symbol;
export interface SeedPrincipal {
  id: string;
  accessStatus: string;
  banned?: boolean | null;
}
export interface SeedScope {
  readonly [scopeBrand]: true;
  readonly organizationId: string;
  readonly collectionId: string;
  readonly actorId: string;
  readonly organizationGrant?: SeedOrganizationGrant;
}
export type SeedEnvironment = Record<string, string | undefined>;
