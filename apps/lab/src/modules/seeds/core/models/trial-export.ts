import { z } from "zod";
export const prepareSeedTrialCsvInput = z
  .object({ requestId: z.uuid(), trialId: z.uuid() })
  .strict();
