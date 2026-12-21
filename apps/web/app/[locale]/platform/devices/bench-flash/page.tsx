import { CalibrationGate } from "@/components/calibrations/calibration-gate";
import { BenchFlasher } from "@/components/iot-devices/flash/bench-flasher";
import { notFound } from "next/navigation";
import { env } from "~/env";

/** A prototype for the bench: it exists only on a local build, and only behind the device flag. */
export default function BenchFlashPage() {
  const isLocalBuild = env.NEXT_PUBLIC_ENVIRONMENT === "local";
  if (!isLocalBuild) {
    notFound();
  }

  return (
    <CalibrationGate>
      <BenchFlasher />
    </CalibrationGate>
  );
}
