import { describe, expect, it } from "vitest";

import { zPublishableResourceType } from "../visibility/visibility.schema.js";
import {
  zCreateCollaboratorBody,
  zGranteeType,
  zGranteeUser,
  zGrantRole,
  zResourceGrant,
  zSearchGranteeUsersQuery,
  zShareableRole,
  zSharingResourceType,
  zUpdateCollaboratorBody,
} from "./sharing.schema.js";

describe("zSharingResourceType", () => {
  it("covers every resource type that can hold a grant, devices included", () => {
    expect([...zSharingResourceType.options].sort()).toEqual([
      "calibration_definition",
      "device",
      "device_group",
      "experiment",
      "macro",
      "protocol",
      "workbook",
    ]);
  });

  it("is the publishable set plus devices — shareable and publishable are not the same question", () => {
    // A device can be shared but never published: it stays private for good, so no
    // route may write its visibility.
    expect([...zPublishableResourceType.options].sort()).toEqual([
      "calibration_definition",
      "experiment",
      "macro",
      "protocol",
      "workbook",
    ]);
    expect(zPublishableResourceType.safeParse("device").success).toBe(false);
  });
});

describe("zGranteeType", () => {
  it("covers every grantee the grants table and the evaluator take", () => {
    expect([...zGranteeType.options].sort()).toEqual(["organization", "team", "user"]);
  });
});

describe("zResourceGrant response schema", () => {
  const base = {
    id: "11111111-1111-1111-1111-111111111111",
    resourceType: "macro" as const,
    resourceId: "22222222-2222-2222-2222-222222222222",
    granteeType: "user" as const,
    granteeId: "33333333-3333-3333-3333-333333333333",
    createdAt: "2026-07-22T00:00:00.000Z",
    createdBy: null,
    isOutsideCollaborator: true,
    grantee: {
      type: "user" as const,
      displayName: null,
      email: null,
      avatarUrl: null,
      memberCount: null,
    },
  };

  it("accepts every grant-role enum value", () => {
    for (const role of zGrantRole.options) {
      expect(zResourceGrant.safeParse({ ...base, role }).success).toBe(true);
    }
  });

  it("still deserializes a stored 'owner' row", () => {
    // Nothing writes `owner` and no caller may send it, but rows that hold it have to
    // keep listing — which is the whole reason the response enum stays wider.
    expect(zResourceGrant.safeParse({ ...base, role: "owner" }).success).toBe(true);
  });

  it("carries a team grantee's head count and no head count for anyone else", () => {
    const team = {
      ...base,
      role: "viewer" as const,
      granteeType: "team" as const,
      isOutsideCollaborator: false,
      grantee: {
        type: "team" as const,
        displayName: "Field crew",
        email: null,
        avatarUrl: null,
        memberCount: 4,
      },
    };
    expect(zResourceGrant.safeParse(team).success).toBe(true);
    // Required, not optional: a missing count would render as an empty team.
    const { memberCount: _omitted, ...withoutCount } = team.grantee;
    expect(zResourceGrant.safeParse({ ...team, grantee: withoutCount }).success).toBe(false);
  });

  it("rejects a role outside the grant-role enum (no unknown role leaks to clients)", () => {
    expect(zResourceGrant.safeParse({ ...base, role: "superuser" }).success).toBe(false);
    // The retired spelling included: it is not a role any longer.
    expect(zResourceGrant.safeParse({ ...base, role: "member" }).success).toBe(false);
  });
});

describe("the grantable role set is narrower than the stored one", () => {
  const body = {
    granteeType: "user" as const,
    granteeId: "33333333-3333-3333-3333-333333333333",
  };

  it("refuses 'owner' on create and update", () => {
    // `owner` means "answerable through the owning organization", which is not
    // something a share can hand over — so it must not be reachable as a write.
    expect(zCreateCollaboratorBody.safeParse({ ...body, role: "owner" }).success).toBe(false);
    expect(zUpdateCollaboratorBody.safeParse({ role: "owner" }).success).toBe(false);
  });

  it("accepts each grantable role on create and update", () => {
    for (const role of zShareableRole.options) {
      expect(zCreateCollaboratorBody.safeParse({ ...body, role }).success).toBe(true);
      expect(zUpdateCollaboratorBody.safeParse({ role }).success).toBe(true);
    }
  });

  it("defaults an omitted create role to the least-privilege tier", () => {
    const parsed = zCreateCollaboratorBody.parse(body);
    expect(parsed.role).toBe("viewer");
  });

  it("is a strict subset of what a response may carry", () => {
    for (const role of zShareableRole.options) {
      expect(zGrantRole.options).toContain(role);
    }
    expect(zShareableRole.options.length).toBeLessThan(zGrantRole.options.length);
  });
});

describe("zSearchGranteeUsersQuery", () => {
  const path = { resourceType: "experiment", id: "123e4567-e89b-12d3-a456-426614174000" };

  it("defaults to 20 results and trims the query", () => {
    const result = zSearchGranteeUsersQuery.parse({ ...path, query: "  jo " });
    expect(result.query).toBe("jo");
    expect(result.limit).toBe(20);
  });

  it.each([undefined, "", "a", "  a  "])("rejects the query %j", (query) => {
    expect(zSearchGranteeUsersQuery.safeParse({ ...path, query }).success).toBe(false);
  });

  it.each([0, 21, 50])("rejects limit %i rather than clamping it", (limit) => {
    expect(zSearchGranteeUsersQuery.safeParse({ ...path, query: "jo", limit }).success).toBe(false);
  });
});

describe("grantee search exact-match evidence", () => {
  const row = {
    userId: "123e4567-e89b-12d3-a456-426614174000",
    firstName: "Lin",
    lastName: "Zhao",
    email: null,
    avatarUrl: null,
    organizationRole: null,
    existingGrantRole: null,
  };
  it("requires explicit evidence even when the address is hidden", () => {
    expect(zGranteeUser.safeParse(row).success).toBe(false);
    expect(zGranteeUser.parse({ ...row, matchedEmail: true })).toMatchObject({
      email: null,
      matchedEmail: true,
    });
    expect(zGranteeUser.parse({ ...row, matchedEmail: false }).matchedEmail).toBe(false);
  });
});
