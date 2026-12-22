import { useQueryClient } from "@tanstack/react-query";
import React, { useState } from "react";
import { toast } from "sonner-native";
import { devSeedMeasurements } from "~/features/recent-measurements/services/dev-seed-measurements";
import { createLogger } from "~/shared/observability/logger";
import { Button } from "~/shared/ui/Button";
import { Input } from "~/shared/ui/Input";
import { Sheet } from "~/shared/ui/sheet";

const log = createLogger("dev-seed");

interface DevSeedMeasurementsDialogProps {
  visible: boolean;
  onClose: () => void;
}

export function DevSeedMeasurementsDialog({ visible, onClose }: DevSeedMeasurementsDialogProps) {
  const queryClient = useQueryClient();
  const [countText, setCountText] = useState("10");
  const [isSeeding, setIsSeeding] = useState(false);

  const handleGenerate = async () => {
    // Strict: parseInt would accept "12abc" as 12. number-pad doesn't stop a
    // paste, so validate the whole string is digits with no leading zero.
    const trimmed = countText.trim();
    if (!/^[1-9]\d*$/.test(trimmed)) {
      toast.error("Enter a positive integer");
      return;
    }
    const count = Number(trimmed);
    setIsSeeding(true);
    try {
      const saved = await devSeedMeasurements(count);
      await queryClient.invalidateQueries({ queryKey: ["measurements"] });
      toast.success(`Seeded ${saved} measurement${saved === 1 ? "" : "s"}`);
      onClose();
    } catch (err) {
      log.error("seed failed", { err: (err as Error)?.message });
      toast.error("Failed to seed — see console");
    } finally {
      setIsSeeding(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Seed measurements (DEV)"
      description="Creates fake pending rows and enqueues them. Exercises queue + publisher without a real physical device."
    >
      <Input
        asBottomSheet
        keyboardType="number-pad"
        value={countText}
        onChangeText={setCountText}
        placeholder="Count"
        selectTextOnFocus
        containerStyle={{ marginBottom: 0 }}
      />
      <Button
        title={isSeeding ? "Seeding…" : "Generate"}
        variant="primary"
        onPress={handleGenerate}
        isDisabled={isSeeding}
      />
      <Button title="Cancel" variant="quiet" onPress={onClose} isDisabled={isSeeding} />
    </Sheet>
  );
}
