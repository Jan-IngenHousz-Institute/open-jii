import z from "zod";

import { zUpdateExperimentBody } from "@repo/api/domains/experiment/experiment.schema";
import { zUpdateMacroRequestBody } from "@repo/api/domains/macro/macro.schema";
import { zUpdateProtocolRequestBody } from "@repo/api/domains/protocol/protocol.schema";

export const editExperimentFormSchema = z
  .object(zUpdateExperimentBody.shape)
  .required({
    name: true,
  })
  .extend({
    id: z.string().guid(),
  });

export type EditExperimentForm = z.infer<typeof editExperimentFormSchema>;

export const editProtocolFormSchema = z
  .object(zUpdateProtocolRequestBody.shape)
  .required({
    name: true,
    family: true,
  })
  .extend({
    id: z.string().guid(),
  });

export type EditProtocolForm = z.infer<typeof editProtocolFormSchema>;

export const editMacroFormSchema = z
  .object(zUpdateMacroRequestBody.shape)
  .required({
    name: true,
    language: true,
  })
  .extend({
    id: z.string().guid(),
  });

export type EditMacroForm = z.infer<typeof editMacroFormSchema>;
