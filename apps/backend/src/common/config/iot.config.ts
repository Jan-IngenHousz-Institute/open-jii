import { registerAs } from "@nestjs/config";
import { z } from "zod";

const zDeviceMaintenanceMode = z.enum(["list", "apply"]);

export type DeviceMaintenanceMode = z.infer<typeof zDeviceMaintenanceMode>;

/** `list` only logs what device maintenance would change. Any other word stops the start. */
export default registerAs("iot", () => ({
  deviceMaintenanceMode: zDeviceMaintenanceMode
    .default("list")
    .parse(process.env.DEVICE_MAINTENANCE_MODE),
}));
