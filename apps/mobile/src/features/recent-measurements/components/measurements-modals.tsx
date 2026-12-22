import React from "react";
import { FailedUploadPanel } from "~/features/recent-measurements/components/failed-upload-panel";
import { MeasurementMacroPreview } from "~/features/recent-measurements/components/measurement-macro-preview";
import type { StoredMeasurement } from "~/shared/db/measurements-storage";
import { parseQuestions } from "~/shared/measurements/convert-cycle-answers-to-array";
import { getCommentFromMeasurementResult } from "~/shared/measurements/measurement-annotations";
import { CommentModal } from "~/shared/ui/measurement/comment-modal";
import { MeasurementQuestionsModal } from "~/shared/ui/measurement/measurement-questions-modal";

export type ModalState =
  | { kind: "none" }
  | {
      kind: "questions" | "comment";
      measurement: StoredMeasurement;
      failureReason: string | null;
    };

interface Props {
  state: ModalState;
  onClose: () => void;
  onSaveComment: (m: StoredMeasurement, text: string) => Promise<void>;
}

export function MeasurementsModals({ state, onClose, onSaveComment }: Props) {
  if (state.kind === "questions") {
    const m = state.measurement;
    return (
      <MeasurementQuestionsModal
        visible
        measurement={m}
        onClose={onClose}
        onSaveComment={(text) => onSaveComment(m, text)}
        notice={
          m.status === "failed" ? (
            <FailedUploadPanel measurement={m} reason={state.failureReason} onDone={onClose} />
          ) : null
        }
      >
        {/* Mounted with the sheet, so the macro is fetched and re-run only
            once a measurement is actually opened. */}
        <MeasurementMacroPreview measurement={m} />
      </MeasurementQuestionsModal>
    );
  }

  if (state.kind === "comment") {
    const m = state.measurement;
    return (
      <CommentModal
        visible
        initialText={getCommentFromMeasurementResult(m.data.measurementResult)}
        experimentName={m.data.metadata.experimentName}
        questions={parseQuestions(m.data.measurementResult)}
        timestamp={m.data.metadata.timestamp}
        onSave={async (text) => {
          await onSaveComment(m, text);
          onClose();
        }}
        onCancel={onClose}
      />
    );
  }

  return null;
}
