import { z } from "zod";

/**
 * A bare Research Organization Registry identifier, such as `04qw24q55`, in ROR's own
 * pattern. Apart from the rest of the ROR schema because the organization schema needs it
 * and the ROR schema needs the organization type.
 */
export const zRorId = z
  .string()
  .regex(/^0[a-hj-km-np-tv-z0-9]{6}[0-9]{2}$/)
  .describe("Bare ROR identifier, such as 04qw24q55");
export type RorId = z.infer<typeof zRorId>;
