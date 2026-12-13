import { afterEach, expect, it, vi } from "vitest";

import type { Transaction } from "../../../../common/transaction.server.ts";
import {
  administrationMessages,
  holdsAdministration,
  recordAdministrationRefusal,
  startAdministrationRefusalSummary,
  takeObservedAdministrationRefusals,
} from "./admin-membership.server.ts";

afterEach(() => {
  vi.useRealTimers();
  takeObservedAdministrationRefusals();
});

it("logs a payload-free daily count of distinct administrators observed failing the proof", () => {
  vi.useFakeTimers();
  const lines: string[] = [];
  const stop = startAdministrationRefusalSummary((line) => lines.push(line));
  recordAdministrationRefusal("private-admin-a");
  recordAdministrationRefusal("private-admin-a");
  recordAdministrationRefusal("private-admin-b");
  vi.advanceTimersByTime(24 * 60 * 60 * 1000);
  vi.advanceTimersByTime(24 * 60 * 60 * 1000);
  stop();
  expect(lines.map((line) => JSON.parse(line))).toEqual([
    { job: "admin-membership-refusals-observed", admins: 2 },
    { job: "admin-membership-refusals-observed", admins: 0 },
  ]);
  expect(lines.join("")).not.toContain("private-admin");
});

it("rejects forged, stale and foreign proofs before reading the database", async () => {
  const tx = new Proxy(
    {},
    {
      get() {
        throw new Error("No database read expected");
      },
    },
  ) as Transaction;
  const environment = {
    AUTH_PROVIDERS: "openjii",
    OPENJII_AUTH_URL: "http://localhost:3999/api/auth",
    OPENJII_ADMIN_ORG_ID: "1beb5413-3b39-4d16-81b9-87ea686dfb45",
    OPENJII_SESSION_COOKIE: "better-auth.dev.session_token",
    OPENJII_LOGIN_URL: "http://localhost:3999/login",
  };
  const forged = {
    userId: "admin",
    sessionId: "session",
    accountId: "account",
    subject: "subject",
    role: "owner" as const,
    checkedAt: Date.now(),
  };
  const actor = { id: "admin" };
  const session = { id: "session" };
  expect(await holdsAdministration(tx, environment, undefined, actor, session)).toBe(false);
  expect(await holdsAdministration(tx, environment, forged, actor, session)).toBe(false);
});

it("explains each refusal without naming the person", () => {
  for (const message of Object.values(administrationMessages)) {
    expect(message).toMatch(/dministration/);
    expect(message).not.toMatch(/@|token|cookie/i);
  }
});
