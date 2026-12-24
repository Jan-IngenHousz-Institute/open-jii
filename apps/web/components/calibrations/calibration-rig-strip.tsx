"use client";

import { useLocale } from "@/hooks/useLocale";
import { Plus } from "lucide-react";

import type {
  BenchInstrumentDeclaration,
  BenchInstrumentDeclarationRevision,
} from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { CaptureProcedure } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import {
  DUT_ROLE,
  MAX_RIG_INSTRUMENTS,
} from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import type { BenchInstrumentSummary } from "@repo/iot";
import { benchInstrumentSummaries } from "@repo/iot";
import { Button } from "@repo/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu";

import { CalibrationRigLine } from "./calibration-rig-line";
import { formatList } from "./format-list";
import { formatRange } from "./format-range";
import type { AuxiliaryInstrument } from "./procedure-edits";
import {
  addInstrument,
  instrumentRoleUsage,
  isAuxiliaryInstrument,
  removeInstrument,
  renameInstrumentRole,
  replaceInstrument,
  uniqueRole,
} from "./procedure-edits";
import { namedRevision, readSources, setpointTargets } from "./rig-sources";

/** What each bench instrument is for, as its driver describes itself, keyed by model. */
const INSTRUMENT_PURPOSE: Partial<Record<string, string>> = {
  "kiprim-dc": "iot.calibration.rig.purpose.kiprim-dc",
  "calitool-spectral-board": "iot.calibration.rig.purpose.calitool-spectral-board",
  "minipar-reference": "iot.calibration.rig.purpose.minipar-reference",
  "micropython-par-reference": "iot.calibration.rig.purpose.micropython-par-reference",
};

/** Channels named per instrument before the rest are counted: a twelve-channel board would fill the menu. */
const OFFERED_CHANNELS = 3;

interface CalibrationRigStripProps {
  procedure: CaptureProcedure;
  family: CalibrationFamily;
  /** The declarations of the calibration's organization an author may choose, each at its latest revision. */
  offered: readonly BenchInstrumentDeclaration[];
  /** Every declared revision loaded, the ones the rig names included. */
  declared: readonly BenchInstrumentDeclarationRevision[];
  canEdit: boolean;
  onChange: (procedure: CaptureProcedure) => void;
}

/** The rig is the context the steps are written against, not a step in the flow. */
export function CalibrationRigStrip({
  procedure,
  family,
  offered,
  declared,
  canEdit,
  onChange,
}: CalibrationRigStripProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();

  const instruments = benchInstrumentSummaries();
  const auxiliary = procedure.instruments.filter(isAuxiliaryInstrument);
  const takenRoles = procedure.instruments.map((instrument) => instrument.role);
  const usage = instrumentRoleUsage(procedure);
  const hasRoomForMore = procedure.instruments.length < MAX_RIG_INSTRUMENTS;
  const targets = setpointTargets(procedure, family, declared);
  const sources = readSources(procedure, family, declared);
  const hasDeclarations = offered.length > 0;

  function setpointsFor(role: string) {
    return targets.find((target) => target.role === role)?.setpoints ?? [];
  }

  function readingsFor(role: string) {
    return sources.find((source) => source.role === role)?.offered ?? [];
  }

  function handleAddDeclared(declaration: BenchInstrumentDeclaration) {
    const { name, identityText, revision } = declaration.latestRevision;
    onChange(
      addInstrument(procedure, {
        role: uniqueRole(name.toLowerCase(), takenRoles),
        handshake: identityText,
        declaration: { id: declaration.id, revision },
      }),
    );
  }

  function renderDeclaredOption(declaration: BenchInstrumentDeclaration) {
    const { name, revision, setpoints, readings } = declaration.latestRevision;
    const channels = [...setpoints, ...readings].map((channel) => channel.name);
    const shown = channels.slice(0, OFFERED_CHANNELS).join(", ");
    const hidden = channels.length - OFFERED_CHANNELS;

    return (
      <DropdownMenuItem
        key={declaration.id}
        className="flex-col items-start gap-0.5"
        onSelect={() => handleAddDeclared(declaration)}
      >
        <span>{name}</span>
        <span className="text-xs">{t("iot.calibration.rig.revision", { revision })}</span>
        <span className="text-muted-foreground font-mono text-[11px]">
          {shown}
          {hidden > 0 && ` ${t("iot.calibration.rig.andMore", { count: hidden })}`}
        </span>
      </DropdownMenuItem>
    );
  }

  function handleAdd(instrument: BenchInstrumentSummary) {
    onChange(
      addInstrument(procedure, {
        role: uniqueRole(instrument.model.replace(/-/g, "_"), takenRoles),
        handshake: instrument.identityToken,
        model: instrument.model,
      }),
    );
  }

  function renderAddOption(instrument: BenchInstrumentSummary) {
    const channels = [
      ...instrument.setpoints.map((setpoint) => setpoint.name),
      ...instrument.readings.map((reading) => reading.name),
    ];
    const shown = channels.slice(0, OFFERED_CHANNELS).join(", ");
    const hidden = channels.length - OFFERED_CHANNELS;
    const purpose = INSTRUMENT_PURPOSE[instrument.model];

    return (
      <DropdownMenuItem
        key={instrument.model}
        className="flex-col items-start gap-0.5"
        onSelect={() => handleAdd(instrument)}
      >
        <span className="font-mono">{instrument.model}</span>
        {purpose !== undefined && <span className="text-xs">{t(purpose)}</span>}
        <span className="text-muted-foreground font-mono text-[11px]">
          {shown}
          {hidden > 0 && ` ${t("iot.calibration.rig.andMore", { count: hidden })}`}
        </span>
      </DropdownMenuItem>
    );
  }

  function renderInstrument(instrument: AuxiliaryInstrument, index: number) {
    return (
      <CalibrationRigLine
        // Positional, so renaming a role does not remount its line mid-keystroke.
        key={index}
        instrument={instrument}
        instruments={instruments}
        offered={offered}
        named={namedRevision(instrument, declared)}
        takenRoles={takenRoles}
        usedBySteps={usage[instrument.role] ?? 0}
        setpoints={setpointsFor(instrument.role)}
        readings={readingsFor(instrument.role)}
        canEdit={canEdit}
        onChange={(next) => onChange(replaceInstrument(procedure, instrument.role, next))}
        onRename={(role) => onChange(renameInstrumentRole(procedure, instrument.role, role))}
        onRemove={() => onChange(removeInstrument(procedure, instrument.role))}
      />
    );
  }

  const dutSetpoints = setpointsFor(DUT_ROLE);

  return (
    <div className="space-y-2">
      <ul className="grid grid-cols-[max-content_1fr_auto] gap-x-6">
        <li className="col-span-3 grid grid-cols-subgrid items-baseline py-1 text-[15px] leading-7">
          <span className="font-mono">{DUT_ROLE}</span>
          <p className="text-muted-foreground min-w-0">
            {t("iot.calibration.rig.dut")}
            {dutSetpoints.length > 0 && (
              <span className="text-sm">
                {", "}
                {t("iot.calibration.rig.drives")}{" "}
                <span className="font-mono">
                  {formatList(locale, dutSetpoints.map(formatRange))}
                </span>
              </span>
            )}
          </p>
        </li>

        {auxiliary.map(renderInstrument)}
      </ul>

      {canEdit && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground -ml-2.5 h-7"
              disabled={!hasRoomForMore}
            >
              <Plus className="size-3.5" aria-hidden />
              {t("iot.calibration.rig.add")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            {instruments.map(renderAddOption)}

            {hasDeclarations && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-muted-foreground text-xs font-normal">
                  {t("iot.calibration.rig.declaredByOrganization")}
                </DropdownMenuLabel>
                {offered.map(renderDeclaredOption)}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
