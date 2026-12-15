import { SignedInUserThrottlerGuard } from "./signed-in-user-throttler.guard";

interface Request {
  session?: { user?: { id?: string } };
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
}

// The key is a pure function of the request, so the guards' storage and options are not needed.
class SignedInUserKey extends SignedInUserThrottlerGuard {
  key(req: Request): Promise<string> {
    return this.getTracker(req);
  }
}

const signedInUser = Object.create(SignedInUserKey.prototype) as SignedInUserKey;

const NO_SESSION_CASES: [string, Request, string][] = [
  [
    "two or more forwarded-for entries: the second from the right",
    { headers: { "x-forwarded-for": "203.0.113.9, 198.51.100.7, 70.132.0.1" }, ip: "10.0.0.1" },
    "198.51.100.7",
  ],
  [
    "one forwarded-for entry: that entry",
    { headers: { "x-forwarded-for": "198.51.100.7" }, ip: "10.0.0.1" },
    "198.51.100.7",
  ],
  ["no forwarded-for entry: req.ip", { headers: {}, ip: "10.0.0.1" }, "10.0.0.1"],
];

describe("SignedInUserThrottlerGuard", () => {
  it("keys a signed-in person on their user id, whatever the headers say", async () => {
    const req: Request = {
      session: { user: { id: "user-1" } },
      headers: { "x-forwarded-for": "203.0.113.9, 198.51.100.7, 70.132.0.1" },
      ip: "10.0.0.1",
    };

    expect(await signedInUser.key(req)).toBe("user-1");
  });

  it.each(NO_SESSION_CASES)("without a session, keys on %s", async (_, req, expected) => {
    expect(await signedInUser.key(req)).toBe(expected);
  });

  it("without a session, gives one key to a whole IPv6 network", async () => {
    const first = await signedInUser.key({ headers: { "x-forwarded-for": "2001:db8:0:1::a" } });
    const second = await signedInUser.key({ headers: { "x-forwarded-for": "2001:db8:0:1::b" } });

    expect(first).toBe("2001:db8:0:1");
    expect(second).toBe(first);
  });
});
