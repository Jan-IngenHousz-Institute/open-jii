import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { toNodeHandler } from "better-auth/node";
import { emailOTP } from "better-auth/plugins";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, it } from "vitest";

import { db, eq, organizationInvitations } from "@repo/database";

import { authSchema, sharedAuthOptions } from "../options.ts";
import { openJiiOrganization } from "./plugin.ts";

const origin = "http://localhost:3675";
const auth = betterAuth({
  ...sharedAuthOptions,
  baseURL: origin,
  secret: "invitation-cancellation-test-0123456789",
  database: drizzleAdapter(db, { provider: "pg", schema: authSchema }),
  plugins: [emailOTP({ sendVerificationOTP: () => Promise.resolve() }), openJiiOrganization()],
});

async function signIn() {
  const email = `${randomUUID()}@example.com`;
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
  const { otp } = await auth.api.getVerificationOTP({ query: { email, type: "sign-in" } });
  if (!otp) throw new Error("No sign-in code was stored");

  const { headers, response } = await auth.api.signInEmailOTP({
    body: { email, otp },
    returnHeaders: true,
  });
  const cookie = headers
    .getSetCookie()
    .map((value) => value.split(";", 1)[0])
    .join("; ");
  return { email, userId: response.user.id, headers: new Headers({ cookie }) };
}

it("checks owner invitation cancellations through the auth server", async () => {
  const owner = await signIn();
  const admin = await signIn();
  const invitee = await signIn();
  const organization = await auth.api.createOrganization({
    body: { name: "Research group", slug: `research-${randomUUID()}` },
    headers: owner.headers,
  });
  await auth.api.addMember({
    body: { userId: admin.userId, organizationId: organization.id, role: "admin" },
  });

  const invite = (role: "owner" | "member") =>
    auth.api.createInvitation({
      body: { email: invitee.email, role, organizationId: organization.id },
      headers: owner.headers,
    });

  const handle = toNodeHandler(auth);
  const server = createServer((incoming, outgoing) => {
    void handle(incoming, outgoing);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("The auth server has no port");
    const url = `http://127.0.0.1:${address.port}${auth.options.basePath}/organization/cancel-invitation`;
    const cancel = async (invitationId: string, session: Headers) => {
      const headers = new Headers(session);
      headers.set("origin", origin);
      headers.set("content-type", "application/json");
      const response = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ invitationId }),
      });
      const body: unknown = await response.json();
      return { status: response.status, body };
    };

    const ownerInvitation = await invite("owner");
    expect(await cancel(ownerInvitation.id, admin.headers)).toMatchObject({
      status: 403,
      body: { message: "Only an organization owner can cancel an owner invitation." },
    });
    expect(
      await db
        .select({ status: organizationInvitations.status })
        .from(organizationInvitations)
        .where(eq(organizationInvitations.id, ownerInvitation.id)),
    ).toEqual([{ status: "pending" }]);

    expect(await cancel(ownerInvitation.id, owner.headers)).toMatchObject({
      status: 200,
      body: { status: "canceled" },
    });
    const memberInvitation = await invite("member");
    expect(await cancel(memberInvitation.id, admin.headers)).toMatchObject({
      status: 200,
      body: { status: "canceled" },
    });
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
