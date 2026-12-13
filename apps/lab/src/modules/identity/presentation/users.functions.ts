import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";

import { database } from "../../../db/client.server.ts";
import { listAccessUsers } from "../application/use-cases/list-access-users/list-access-users.server.ts";
import { auth } from "../infrastructure/better-auth/auth.server.ts";
import { ensureAdmin } from "./auth.functions.ts";
export const listUsers = createServerFn({ method: "GET" })
  .validator(
    z.object({
      offset: z.number().int().nonnegative().default(0),
      search: z.string().default(""),
    }),
  )
  .handler(async ({ data }) => {
    await ensureAdmin();
    const result = await auth().api.listUsers({
      headers: getRequestHeaders(),
      query: {
        limit: 50,
        offset: data.offset,
        searchValue: data.search || undefined,
        searchField: "email",
        sortBy: "name",
        sortDirection: "asc",
      },
    });
    return {
      ...result,
      users: await listAccessUsers(database().db, data.offset, data.search),
    };
  });
export const manageUser = createServerFn({ method: "POST" })
  .validator(
    z.discriminatedUnion("action", [
      z.object({
        action: z.literal("setRole"),
        userId: z.string().min(1),
        role: z.enum(["user", "admin"]),
      }),
      z.object({
        action: z.literal("banUser"),
        userId: z.string().min(1),
        banReason: z.string().min(1),
      }),
      z.object({ action: z.literal("unbanUser"), userId: z.string().min(1) }),
      z.object({
        action: z.literal("removeGithubSignIn"),
        userId: z.string().min(1),
        reason: z.string().trim().min(1).max(2000),
      }),
    ]),
  )
  .handler(async ({ data }) => {
    await ensureAdmin();
    const headers = getRequestHeaders();
    if (data.action === "setRole")
      await auth().api.setRole({
        headers,
        body: { userId: data.userId, role: data.role },
      });
    if (data.action === "banUser")
      await auth().api.banUser({
        headers,
        body: { userId: data.userId, banReason: data.banReason },
      });
    if (data.action === "unbanUser")
      await auth().api.unbanUser({ headers, body: { userId: data.userId } });
    if (data.action === "removeGithubSignIn")
      await auth().api.removeGithubSignIn({
        headers,
        body: { userId: data.userId, reason: data.reason },
      });
    return { ok: true };
  });
