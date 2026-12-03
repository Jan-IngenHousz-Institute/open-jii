import { z } from "zod";

import { zMyOrganizationList } from "../organization/organization.schema.ts";
import { zUser } from "./user.schema.ts";

export const zWhoAmIInput = z.strictObject({});

export const zWhoAmIOutput = z.object({
  user: zUser,
  organizations: zMyOrganizationList,
});
