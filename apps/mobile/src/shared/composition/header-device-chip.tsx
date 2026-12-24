import { useDeviceChip } from "~/features/connection/hooks/use-device-chip";
import { DeviceChip } from "~/shared/ui/widgets/device-chip";
import type { DeviceChipProps } from "~/shared/ui/widgets/device-chip";

// Wired locally so the device/battery subscriptions re-render only the
// chip, not the enclosing header/layout.
export function HeaderDeviceChip(props: Pick<DeviceChipProps, "onPicture" | "compact">) {
  return <DeviceChip {...useDeviceChip()} {...props} />;
}
