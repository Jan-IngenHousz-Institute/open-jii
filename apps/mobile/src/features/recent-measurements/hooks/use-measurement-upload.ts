import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner-native";
import type { ScanResultEntry } from "~/features/measurement-flow/domain/flow-transitions";
import { useMeasurements } from "~/features/recent-measurements/hooks/use-measurements";
import { buildUploadPayload } from "~/features/recent-measurements/services/build-upload-payload";
import { createUnsavedMeasurementsExport } from "~/features/recent-measurements/services/export-measurements";
import { getOutbox } from "~/shared/composition/upload";
import type { Measurement } from "~/shared/db/measurements-storage";
import { saveReadingPreview } from "~/shared/db/reading-previews";
import { readingPreviewKey } from "~/shared/hooks/use-reading-preview";
import { useTranslation } from "~/shared/i18n";
import { getMeasurementLocation } from "~/shared/location/measurement-location";
import { getClientMetadata } from "~/shared/measurements/client-metadata";
import { AnswerData } from "~/shared/measurements/convert-cycle-answers-to-array";
import { getMeasurementMqttTopic } from "~/shared/measurements/measurement-topic";
import type { ReadingPreview } from "~/shared/measurements/reading-preview";
import { createLogger } from "~/shared/observability/logger";
import { whenDeviceIdentityLoaded } from "~/shared/stores/device-identity-store";
import { useLastSavedStore } from "~/shared/stores/last-saved-store";
import { showAlert } from "~/shared/ui/AlertDialog";

const log = createLogger("measurement-upload");

type TFn = ReturnType<typeof useTranslation>["t"];

function promptMeasurementFileSave(t: TFn, measurements: Measurement[]) {
  const saveLabel = t("recentMeasurements:alerts.saveToFileButton");
  const save = createUnsavedMeasurementsExport(measurements, saveLabel);

  function prompt() {
    showAlert(
      t("recentMeasurements:alerts.saveErrorTitle"),
      t("recentMeasurements:alerts.saveErrorMessage", { count: measurements.length }),
      [
        { text: saveLabel, variant: "primary", onPress: saveToFile },
        { text: t("common:dismiss"), variant: "quiet" },
      ],
      // Once the flow moves on, these readings exist nowhere else.
      { dismissible: false },
    );
  }

  function saveToFile() {
    save().catch((error: unknown) => {
      log.error("Failed to export measurements to file", {
        err: error instanceof Error ? error.message : "Unknown error",
      });
      toast.error(t("recentMeasurements:alerts.saveToFileError"));
      prompt();
    });
  }

  prompt();
}

interface SharedUploadArgs {
  timestamp: string;
  timezone: string;
  experimentName: string;
  experimentId: string;
  protocolId: string;
  protocolName: string;
  userId: string;
  macro: { id: string; name: string; filename: string } | null;
  questions: AnswerData[];
  commentText?: string;
  workbookVersionId: string;
  /** The workbook that version belongs to; stored so re-runs survive re-linking. */
  workbookId?: string;
  /** Stable UUID for the complete workbook attempt, across sequential nodes. */
  workbookRunId: string;
}

export function useMeasurementUpload() {
  const queryClient = useQueryClient();
  const { saveMeasurement } = useMeasurements();
  const { t } = useTranslation(["common", "recentMeasurements"]);

  const mutation = useMutation({
    // Save runs locally; the Outbox handles offline/online itself, so
    // there's no reason to pause the mutation off-network.
    networkMode: "always",
    mutationFn: async ({
      results,
      timestamp,
      timezone,
      experimentName,
      experimentId,
      protocolId,
      protocolName,
      userId,
      macro,
      questions,
      commentText,
      workbookVersionId,
      workbookId,
      workbookRunId,
    }: SharedUploadArgs & {
      results: {
        rawMeasurement: any;
        device?: ScanResultEntry["device"];
        // Dispatch rounds: the protocol this device actually ran; overrides
        // the batch-level protocolId/protocolName for this result only.
        protocolId?: string;
        protocolName?: string;
        macroContext?: Record<string, unknown>;
        /** For the lists on this phone only; never part of the payload. */
        preview?: ReadingPreview;
      }[];
    }) => {
      // Reject malformed input instead of resolving as a no-op. `typeof
      // null === "object"` would otherwise slip a null through to
      // buildUploadPayload() and crash reading its fields, and a
      // silent success would let the flow advance with nothing saved.
      for (const { rawMeasurement } of results) {
        if (rawMeasurement === null || typeof rawMeasurement !== "object") {
          throw new Error(
            `Invalid rawMeasurement: expected object, got ${rawMeasurement === null ? "null" : typeof rawMeasurement}`,
          );
        }
      }
      if (results.length === 0) {
        throw new Error("No measurements to upload");
      }

      // Topics carry the phone's thing name; await rehydration structurally
      // rather than relying on upload always happening late in the session.
      await whenDeviceIdentityLoaded();

      // One fix per round: all devices measured at the same physical spot.
      const location = await getMeasurementLocation();

      const savedIds: string[] = [];
      const unsaved: Measurement[] = [];
      let lastStorageError: unknown;

      for (const result of results) {
        const { rawMeasurement, device, macroContext } = result;
        const topic = getMeasurementMqttTopic({ experimentId });
        const measurementData = buildUploadPayload({
          rawMeasurement,
          userId,
          protocolId: result.protocolId ?? protocolId,
          macro,
          timestamp,
          timezone,
          questions,
          commentText,
          workbookRunId,
          workbookVersionId,
          workbookId,
          macroContext,
          fallbackDeviceId: device?.id,
          fallbackDeviceAddress: device?.address,
          fallbackDeviceFamily: device?.family,
          fallbackDeviceFirmware: device?.firmwareVersion,
          location,
          client: getClientMetadata(),
        });

        const measurement = {
          topic,
          measurementResult: measurementData,
          metadata: {
            experimentName,
            protocolName: result.protocolName ?? protocolName,
            timestamp: measurementData.timestamp,
          },
        };

        try {
          const id = await saveMeasurement(measurement, "pending");
          savedIds.push(id);
          if (result.preview) {
            queryClient.setQueryData(readingPreviewKey(id), result.preview);
            void saveReadingPreview(id, result.preview);
          }
        } catch (storageError) {
          log.error("Failed to save measurement to local storage", {
            err: (storageError as Error)?.message,
          });
          lastStorageError = storageError;
          unsaved.push(measurement);
          // Keep saving the remaining devices' measurements; one bad row
          // shouldn't discard the rest of the round.
        }
      }

      if (unsaved.length > 0) promptMeasurementFileSave(t, unsaved);

      getOutbox().enqueueMany(savedIds);
      if (savedIds.length > 0) useLastSavedStore.getState().mark(savedIds);

      // Rethrow when nothing persisted so callers awaiting the upload can
      // distinguish a failed local save from success and avoid advancing the
      // flow with nothing saved.
      if (savedIds.length === 0) {
        throw lastStorageError instanceof Error
          ? lastStorageError
          : new Error("Failed to save measurements");
      }
    },
  });

  return {
    isUploading: mutation.isPending,
    uploadMeasurements: mutation.mutateAsync,
    uploadMeasurement: (args: SharedUploadArgs & { rawMeasurement: any }) => {
      const { rawMeasurement, ...shared } = args;
      return mutation.mutateAsync({
        ...shared,
        results: [{ rawMeasurement }],
      });
    },
  };
}
