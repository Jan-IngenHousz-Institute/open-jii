"use client";

import { useLocale } from "@/hooks/useLocale";

import type {
  BenchInstrumentDeclaration,
  BenchInstrumentDeclarationRevision,
} from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import { useTranslation } from "@repo/i18n";
import type { BenchInstrumentSummary } from "@repo/iot";
import { DECLARED_MODEL_PREFIX } from "@repo/iot";

import { CalibrationRowRemove } from "./calibration-row-remove";
import { formatList } from "./format-list";
import { formatRange } from "./format-range";
import { InlineChoice } from "./inline-choice";
import { InlineToken } from "./inline-token";
import type { AuxiliaryInstrument } from "./procedure-edits";
import { ROLE_PATTERN } from "./procedure-edits";
import type { SetpointOption } from "./rig-sources";

const ANY_INSTRUMENT = "any";

/** One choice per revision, so picking a declaration's newer revision is a change of its own. */
function declaredChoice(declarationId: string, revision: number): string {
  return `${DECLARED_MODEL_PREFIX}${declarationId}:${revision}`;
}

interface CalibrationRigLineProps {
  instrument: AuxiliaryInstrument;
  instruments: BenchInstrumentSummary[];
  /** The declarations of the calibration's organization, each at its latest revision. */
  offered: readonly BenchInstrumentDeclaration[];
  /** The revision this role names, once it has loaded. */
  named: BenchInstrumentDeclarationRevision | undefined;
  /** Every role the rig holds, this one included, so a rename cannot collide. */
  takenRoles: string[];
  /** Steps naming this role; it cannot be removed while any do. */
  usedBySteps: number;
  setpoints: SetpointOption[];
  readings: string[];
  canEdit: boolean;
  onChange: (next: AuxiliaryInstrument) => void;
  onRename: (role: string) => void;
  onRemove: () => void;
}

/** One piece of bench equipment, as the line a step will address it by. */
export function CalibrationRigLine({
  instrument,
  instruments,
  offered,
  named,
  takenRoles,
  usedBySteps,
  setpoints,
  readings,
  canEdit,
  onChange,
  onRename,
  onRemove,
}: CalibrationRigLineProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  const model = instruments.find((candidate) => candidate.model === instrument.model);
  const isUnused = canEdit && usedBySteps === 0;
  const { declaration } = instrument;
  const latest = offered.find((candidate) => candidate.id === declaration?.id)?.latestRevision;
  // A change to the declaration leaves the role where it was until its author picks it again.
  const hasNewerRevision =
    canEdit &&
    declaration !== undefined &&
    latest !== undefined &&
    latest.revision > declaration.revision;
  const choice =
    declaration === undefined
      ? (instrument.model ?? ANY_INSTRUMENT)
      : declaredChoice(declaration.id, declaration.revision);

  // takenRoles carries every role including this one's own, once each; a rename that
  // collides shows up as this role appearing twice, not as it "still" being in the list.
  const isTaken = takenRoles.filter((role) => role === instrument.role).length > 1;
  const roleError = isTaken
    ? t("iot.calibration.rig.roleTaken")
    : ROLE_PATTERN.test(instrument.role)
      ? undefined
      : t("iot.calibration.rig.roleInvalid");

  // Committed, a rename onto a role the rig already holds (the device's included) would
  // merge the two instruments and every step addressing either, past any undoing.
  function validateRole(to: string) {
    const isTakenElsewhere = to !== instrument.role && takenRoles.includes(to);
    if (isTakenElsewhere) {
      return t("iot.calibration.rig.roleTaken");
    }

    return ROLE_PATTERN.test(to) ? undefined : t("iot.calibration.rig.roleInvalid");
  }

  function handleModelChange(value: string) {
    if (value === ANY_INSTRUMENT) {
      onChange({ role: instrument.role, handshake: instrument.handshake });
      return;
    }

    // A handshake the author typed to tell two units apart is theirs to keep; one that
    // only ever named the old instrument is replaced along with it.
    const identity = model?.identityToken ?? named?.identityText;
    const keepsHandshake = instrument.handshake.trim() !== "" && instrument.handshake !== identity;
    const handshakeFor = (identityText: string | undefined) =>
      keepsHandshake ? instrument.handshake : (identityText ?? "");

    const pickedDeclaration = offered.find(
      (candidate) => declaredChoice(candidate.id, candidate.latestRevision.revision) === value,
    );
    if (pickedDeclaration !== undefined) {
      const { revision, identityText } = pickedDeclaration.latestRevision;
      onChange({
        role: instrument.role,
        handshake: handshakeFor(identityText),
        declaration: { id: pickedDeclaration.id, revision },
      });
      return;
    }

    const picked = instruments.find((candidate) => candidate.model === value);
    onChange({
      role: instrument.role,
      model: value,
      handshake: handshakeFor(picked?.identityToken),
    });
  }

  function declaredOption(candidate: BenchInstrumentDeclaration) {
    const { name, revision } = candidate.latestRevision;
    return {
      value: declaredChoice(candidate.id, revision),
      label: name,
      hint: t("iot.calibration.rig.revision", { revision }),
    };
  }

  // Listed even when the organization's list cannot be read or has moved on, so the line names it.
  const namedOption =
    declaration === undefined
      ? []
      : [
          {
            value: choice,
            label: named?.name ?? t("iot.calibration.rig.declaredInstrument"),
            hint: t("iot.calibration.rig.revision", { revision: declaration.revision }),
          },
        ];

  return (
    <li className="group col-span-3 grid grid-cols-subgrid items-baseline py-1 text-[15px] leading-7">
      <InlineToken
        value={instrument.role}
        label={t("iot.calibration.rig.role")}
        canEdit={canEdit}
        mono
        invalid={roleError}
        validate={validateRole}
        onCommit={onRename}
        className="font-mono"
      />

      <p className="min-w-0">
        <InlineChoice
          value={choice}
          label={t("iot.calibration.rig.instrument")}
          options={[
            ...instruments.map((candidate) => ({ value: candidate.model })),
            ...namedOption,
            ...offered.map(declaredOption),
            { value: ANY_INSTRUMENT, label: t("iot.calibration.rig.anyInstrument") },
          ]}
          canEdit={canEdit}
          onCommit={handleModelChange}
        />

        {declaration !== undefined && (
          <span className="text-muted-foreground text-sm">
            {" "}
            {t("iot.calibration.rig.atRevision", { revision: declaration.revision })}
          </span>
        )}

        {hasNewerRevision && (
          <span className="text-muted-foreground/80 ml-2 text-xs italic">
            {t("iot.calibration.rig.newerRevision", { revision: latest.revision })}
          </span>
        )}

        <span className="text-muted-foreground"> {t("iot.calibration.rig.answeringTo")} </span>

        <InlineToken
          value={instrument.handshake}
          label={t("iot.calibration.rig.handshake")}
          canEdit={canEdit}
          mono
          placeholder={t("iot.calibration.rig.anyHandshake")}
          invalid={
            instrument.handshake.trim() === ""
              ? t("iot.calibration.rig.handshakeRequired")
              : undefined
          }
          onCommit={(handshake) => onChange({ ...instrument, handshake })}
        />

        {/* Read as one clause continuing the sentence above, not a second, comma-spliced
            fact bolted on with a middot: "…, and drives X and Y." */}
        {setpoints.length > 0 && (
          <span className="text-muted-foreground text-sm">
            {", "}
            {t("iot.calibration.rig.drives")}{" "}
            <span className="font-mono">{formatList(locale, setpoints.map(formatRange))}</span>
          </span>
        )}

        {readings.length > 0 && (
          <span className="text-muted-foreground text-sm">
            {setpoints.length > 0 ? ` ${t("iot.calibration.produces.and")} ` : ", "}
            {t("iot.calibration.rig.answers")}{" "}
            <span className="font-mono">{formatList(locale, readings)}</span>
          </span>
        )}

        {/* Adding an instrument does nothing on its own until a step drives or reads it. */}
        {isUnused && (
          <span className="text-muted-foreground/80 ml-2 text-xs italic">
            {t("iot.calibration.rig.unused")}
          </span>
        )}
      </p>

      {canEdit && (
        <CalibrationRowRemove
          label={t("iot.calibration.rig.remove", { role: instrument.role })}
          onRemove={onRemove}
          revealClassName="group-hover:text-muted-foreground/70"
          disabled={usedBySteps > 0}
          hidden={usedBySteps > 0}
        />
      )}
    </li>
  );
}
