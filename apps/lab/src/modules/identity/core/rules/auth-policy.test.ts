import { describe, expect, it } from "vitest";

import {
  admittedProfile,
  bootstrapRole,
  isAdministrator,
  requireApproved,
  requireRole,
  safeReturnTo,
} from "./auth-policy.ts";

const profile = {
  sub: "openjii-123",
  email: "scientist@example.org",
  name: "Scientist",
  orgs: ["institute"],
  registered: false,
};
describe("openJII admission", () => {
  it("does not grant access from malformed session claims", () => {
    expect(isAdministrator(["admin"])).toBe(false);
    expect(isAdministrator("user,admin")).toBe(true);
    expect(() => requireApproved(["approved"])).toThrow("approval");
  });
  it("gates on the configured organization only", () => {
    expect(admittedProfile(profile, "institute").sub).toBe(profile.sub);
    expect(
      admittedProfile({ ...profile, orgs: [{ id: "institute", role: "member" }] }, "institute").sub,
    ).toBe(profile.sub);
    expect(() => admittedProfile(profile, "another-org")).toThrow("membership");
    expect(() => admittedProfile({ ...profile, orgs: [] }, "institute")).toThrow("membership");
    expect(admittedProfile({ ...profile, orgs: [] }, "").sub).toBe(profile.sub);
  });
  it("does not gate on onboarding and falls back to email", () => {
    expect(admittedProfile({ ...profile, name: undefined }, "").name).toBe(profile.email);
    expect(admittedProfile(profile, "").registered).toBe(false);
  });
  it("promotes bootstrap emails only and enforces admin access", () => {
    expect(
      bootstrapRole(
        "SCIENTIST@example.org",
        " colleague@example.org, scientist@example.org ",
        true,
      ),
    ).toBe("admin");
    expect(bootstrapRole(profile.email, "", true)).toBe("user");
    expect(bootstrapRole(profile.email, profile.email, false)).toBe("user");
    expect(() => requireRole("user", "admin")).toThrow("admin");
    expect(() => requireRole("admin", "admin")).not.toThrow();
    expect(() => requireRole(undefined, "user")).toThrow();
  });
  describe("same-origin return paths", () => {
    it.each([
      { value: "//x", expected: "/" },
      { value: "/\\x", expected: "/" },
      { value: "/\t/x", expected: "/" },
      { value: "/%09/x", expected: "/%09/x" },
      { value: "\n/x", expected: "/" },
      { value: " /x", expected: "/" },
      { value: "https://x", expected: "/" },
      { value: "/assets?name=two words", expected: "/" },
      { value: "/assets#\\x", expected: "/" },
      { value: undefined, expected: "/" },
      { value: null, expected: "/" },
      { value: 42, expected: "/" },
      { value: "", expected: "/" },
      { value: "assets", expected: "/" },
      { value: "/", expected: "/" },
      { value: "/assets?q=AMB", expected: "/assets?q=AMB" },
      { value: "/account", expected: "/account" },
      { value: "/terms", expected: "/terms" },
      { value: "/l/ABC123", expected: "/l/ABC123" },
      {
        value: "/terms?redirect=%2Fl%2FABC123",
        expected: "/terms?redirect=%2Fl%2FABC123",
      },
      { value: "/%2F/x", expected: "/%2F/x" },
      { value: "/%5Cx", expected: "/%5Cx" },
      {
        value: "/assets?name=two%20words#details",
        expected: "/assets?name=two%20words#details",
      },
    ])("normalizes $value to $expected without leaving the origin", ({ value, expected }) => {
      const result = safeReturnTo(value);
      expect(result).toBe(expected);
      expect(new URL(result, "https://equipment.example").origin).toBe("https://equipment.example");
    });
    it("rejects every C0 control, space and DEL anywhere in the destination", () => {
      for (const code of [...Array.from({ length: 33 }, (_, index) => index), 127]) {
        const character = String.fromCharCode(code);
        for (const value of [
          `/${character}/x`,
          `/assets?q=x${character}y`,
          `/assets#x${character}`,
        ]) {
          expect(safeReturnTo(value), JSON.stringify(value)).toBe("/");
        }
      }
    });
  });
});

it("never preapproves a retired provider identity", async () => {
  const { initialAccess } = await import("./access-policy.server.ts");
  expect(
    initialAccess(
      {
        AUTH_PROVIDERS: "github",
        AUTH_GITHUB_CLIENT_ID: "fixture",
        AUTH_GITHUB_CLIENT_SECRET: "fixture",
        AUTH_GITHUB_ALLOWED_IDS: "90000101",
        AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS: "90000101",
      },
      {
        providerId: "github",
        accountId: "90000101",
        email: "new@example.invalid",
        emailVerified: true,
        retired: true,
      },
    ),
  ).toEqual({ role: "user", accessStatus: "pending" });
});
