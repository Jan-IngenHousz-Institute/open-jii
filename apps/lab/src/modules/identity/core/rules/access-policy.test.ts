import { expect, it } from "vitest";

import { JII_ORGANIZATION_ID } from "../models/jii-organization.ts";
import { initialAccess } from "./access-policy.server.ts";

const github = {
  AUTH_PROVIDERS: "github,openjii",
  AUTH_GITHUB_CLIENT_ID: "fixture",
  AUTH_GITHUB_CLIENT_SECRET: "fixture",
  AUTH_GITHUB_ALLOWED_IDS: "90000101",
  AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000101",
  OPENJII_AUTH_URL: "http://localhost:3999/api/auth",
  OPENJII_ADMIN_ORG_ID: JII_ORGANIZATION_ID,
  OPENJII_SESSION_COOKIE: "better-auth.dev.session_token",
  OPENJII_LOGIN_URL: "http://localhost:3999/login",
  OPENJII_REQUIRED_ORG_ID: JII_ORGANIZATION_ID,
  BOOTSTRAP_ADMIN_EMAILS: "lead@example.invalid",
};
const listedGithub = {
  providerId: "github",
  accountId: "90000101",
  email: "lead@example.invalid",
  emailVerified: true,
};
const listedOpenjii = {
  providerId: "openjii",
  accountId: "lead-subject",
  email: "lead@example.invalid",
  emailVerified: true,
};

it("promotes a listed identity only with live JII membership, keeping register admission unchanged", () => {
  expect(initialAccess(github, listedGithub)).toEqual({
    role: "user",
    accessStatus: "approved",
  });
  expect(initialAccess(github, { ...listedGithub, jiiMember: true })).toEqual({
    role: "admin",
    accessStatus: "approved",
  });
  expect(initialAccess(github, listedOpenjii)).toEqual({
    role: "user",
    accessStatus: "approved",
  });
  expect(initialAccess(github, { ...listedOpenjii, jiiMember: true })).toEqual({
    role: "admin",
    accessStatus: "approved",
  });
});
it("never infers live membership from a saved organization during offline bootstrap", () => {
  expect(
    initialAccess(github, {
      ...listedOpenjii,
      admittedOrgId: JII_ORGANIZATION_ID,
      orgIds: [JII_ORGANIZATION_ID],
    }),
  ).toEqual({ role: "user", accessStatus: "approved" });
});
it("keeps unlisted and unverified identities ordinary even with a membership claim", () => {
  expect(
    initialAccess(github, {
      ...listedOpenjii,
      email: "other@example.invalid",
      jiiMember: true,
    }),
  ).toEqual({ role: "user", accessStatus: "pending" });
  expect(
    initialAccess(github, {
      ...listedOpenjii,
      emailVerified: false,
      jiiMember: true,
    }),
  ).toEqual({ role: "user", accessStatus: "pending" });
  expect(initialAccess(github, { ...listedGithub, retired: true, jiiMember: true })).toEqual({
    role: "user",
    accessStatus: "pending",
  });
});
