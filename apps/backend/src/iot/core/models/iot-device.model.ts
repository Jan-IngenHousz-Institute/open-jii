import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import type { z } from "zod";

import { iotDevices } from "@repo/database";

export const createIotDeviceSchema = createInsertSchema(iotDevices).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
  createdBy: true,
});

export const selectIotDeviceSchema = createSelectSchema(iotDevices).omit({ searchVector: true });

export type CreateIotDeviceDto = z.infer<typeof createIotDeviceSchema>;
/** The lists and the single-device read name the owning organization; the other reads do not. */
export type IotDeviceDto = z.infer<typeof selectIotDeviceSchema> & {
  organizationName?: string | null;
};

export type UpdateIotDeviceDto = Partial<
  Pick<
    IotDeviceDto,
    | "status"
    | "thingArn"
    | "certificateId"
    | "certificateArn"
    | "name"
    | "benchReferenceAt"
    | "benchReferenceBy"
  >
>;

export type IotDeviceDetailDto = IotDeviceDto & { benchReferenceByName?: string };
