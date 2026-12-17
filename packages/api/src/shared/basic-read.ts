import { oc } from "@orpc/contract";
import { z } from "zod";

export const zBasicRead = z.strictObject({
  description: z.string().trim().min(1),
  projection: z.enum(["query", "columns", "distinct", "legacy"]).optional(),
});

export type MeasurementProjection = Exclude<
  z.infer<typeof zBasicRead>["projection"],
  "legacy" | undefined
>;

// The original read grant requires an explicit description. Public API access is independent.
export function basicRead(description: string, projection?: MeasurementProjection | "legacy") {
  const declaration = zBasicRead.parse({ description, projection });
  return oc.meta({
    name: "openjii/basic-read",
    init: (meta) => ({ ...meta, basicRead: declaration }),
  });
}
