import { z } from "zod";

import { zOrganizationRole } from "../organization/organization.schema.ts";

export const zWhoAmIInput = z.strictObject({});

export const zWhoAmIOutput = z.object({
  user: z.object({
    id: z.guid(),
    name: z.string(),
    email: z.string(),
  }),
  organizations: z.array(
    z.object({
      id: z.guid(),
      name: z.string(),
      role: zOrganizationRole,
    }),
  ),
});
