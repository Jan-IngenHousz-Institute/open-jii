"use client";

import type { UnitIdentity } from "@/hooks/iot/useCalibrationCapture/useCalibrationCapture";
import type {
  IdentityQuestion,
  RigRole,
  useCalibrationRig,
} from "@/hooks/iot/useCalibrationRig/useCalibrationRig";
import { useIotBrowserSupport } from "@/hooks/iot/useIotBrowserSupport";
import type { IotDeviceConnection } from "@/hooks/iot/useIotConnections/useIotConnections";
import { getSensorFamilyLabel } from "@/util/sensor-family";
import { Loader2 } from "lucide-react";
import { useId, useState } from "react";

import type { BenchInstrumentDeclaration } from "@repo/api/domains/iot/calibration/iot-bench-instrument-declaration.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { useTranslation } from "@repo/i18n";
import { Alert, AlertDescription } from "@repo/ui/components/alert";
import { Button } from "@repo/ui/components/button";

import { CalibrationDeclarationChoice } from "./calibration-declaration-choice";
import { CalibrationDeclareDialog } from "./calibration-declare-dialog";
import { CalibrationDeclaredOwner } from "./calibration-declared-owner";
import { CalibrationPortRow } from "./calibration-port-row";
import type { PortState } from "./calibration-port-row";

export type CalibrationRig = ReturnType<typeof useCalibrationRig>;

interface CalibrationConnectStepProps {
  family: SensorFamily;
  connection: IotDeviceConnection | undefined;
  /** Whether the unit that answered is the device this session is for. */
  unit: UnitIdentity | undefined;
  /** A session opened only to write starts no run, so a wrong unit is refused in a write's words. */
  isWriteOnly?: boolean;
  isConnecting: boolean;
  error: string | null;
  rig: CalibrationRig;
  onConnect: () => void;
  onDisconnect: () => void;
}

interface Declaring {
  role: RigRole;
  /** The saved declaration to revise; without one the instrument is declared anew. */
  saved?: BenchInstrumentDeclaration;
}

const SECTION_HEADING = "text-muted-foreground text-xs font-medium uppercase tracking-wide";

const ROLE_STATE: Record<RigRole["status"]["kind"], PortState> = {
  idle: "idle",
  connecting: "connecting",
  connected: "connected",
  mismatch: "failed",
  nameMismatch: "idle",
  unrecognised: "failed",
  declarationsUnanswered: "failed",
  namedUnanswered: "failed",
  failed: "failed",
};

/** The platform never reaches hardware; this browser session is the only bridge. */
export function CalibrationConnectStep({
  family,
  connection,
  unit,
  isWriteOnly = false,
  isConnecting,
  error,
  rig,
  onConnect,
  onDisconnect,
}: CalibrationConnectStepProps) {
  const { t } = useTranslation("iot");
  const support = useIotBrowserSupport(family);
  const benchHeadingId = useId();
  const [declaring, setDeclaring] = useState<Declaring>();

  const isConnected = connection !== undefined;
  const wrongFamilyMessage =
    connection !== undefined && connection.family !== family
      ? t("iot.calibration.connect.wrongFamily", { expected: family, actual: connection.family })
      : null;
  // Each port needs a gesture of its own, so nothing else opens while one request is in flight.
  const isOpeningPort = isConnecting || rig.isConnecting;
  const isPortActionBlocked = isOpeningPort || !support.serial;
  const missingRoles = rig.roles.filter(
    (role) => role.required && role.status.kind !== "connected",
  );
  const missingRoleNames = missingRoles.map((role) => role.role).join(", ");
  const hasMissingRoles = missingRoles.length > 0;
  const unsupportedReason =
    support.serialReason === "browser"
      ? t("iot.calibration.connect.unsupportedBrowser")
      : support.serialReason === "device"
        ? t("iot.calibration.connect.unsupportedDevice")
        : null;

  // Opening a port is the step's work, repeated once per instrument; the wizard's own
  // Continue is the only filled button on the page.
  function renderPortButton(
    label: string,
    isOpening: boolean,
    onClick: () => void,
    isWaiting = false,
  ) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isPortActionBlocked || isWaiting}
        onClick={onClick}
      >
        {isOpening && <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />}
        {label}
      </Button>
    );
  }

  function renderReleaseButton(onClick: () => void) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={isPortActionBlocked}
        onClick={onClick}
      >
        {t("iot.calibration.connect.disconnect")}
      </Button>
    );
  }

  function renderDetail(label: string, value: string | undefined) {
    return (
      <>
        {label} {value !== undefined && <span className="font-mono">{value}</span>}
      </>
    );
  }

  // Coefficients are written to whatever is on the port, so what answered has to be the
  // device the session is for. A unit whose handshake announced no identifier cannot be
  // checked, and the row says that rather than implying it passed.
  function renderIdentity() {
    if (unit === undefined) {
      return null;
    }
    if (unit.kind === "mismatch") {
      const wrongUnitKey = isWriteOnly
        ? "iot.calibration.write.wrongUnit"
        : "iot.calibration.connect.wrongUnit";
      return (
        <Alert variant="destructive">
          <AlertDescription>
            {t(wrongUnitKey, {
              reported: unit.reported,
              expected: unit.expected,
            })}
          </AlertDescription>
        </Alert>
      );
    }
    if (unit.kind === "unnamed") {
      return (
        <Alert>
          <AlertDescription>{t("iot.calibration.connect.unnamedUnit")}</AlertDescription>
        </Alert>
      );
    }
    if (unit.kind === "uncomparable") {
      return (
        <Alert>
          <AlertDescription>
            {t("iot.calibration.connect.uncomparableUnit", {
              reported: unit.serial,
              expected: unit.expected,
            })}
          </AlertDescription>
        </Alert>
      );
    }
    return null;
  }

  function renderDevice() {
    // Nothing to say about a port that has not been opened; the family is the row's title.
    const detail =
      connection === undefined
        ? undefined
        : renderDetail(
            t("iot.calibration.connect.connected", { name: connection.label }),
            connection.identity.firmwareVersion,
          );

    return (
      <section className="space-y-2">
        <h3 className={SECTION_HEADING}>{t("iot.calibration.connect.deviceTitle")}</h3>
        <CalibrationPortRow
          state={isConnected ? "connected" : isConnecting ? "connecting" : "idle"}
          title={getSensorFamilyLabel(family)}
          detail={detail}
          note={
            unit?.kind === "match"
              ? t("iot.calibration.connect.unitConfirmed", { serial: unit.serial })
              : unit?.kind === "reported" || unit?.kind === "uncomparable"
                ? t("iot.calibration.connect.unitNamed", { serial: unit.serial })
                : undefined
          }
          action={
            isConnected
              ? renderReleaseButton(onDisconnect)
              : renderPortButton(
                  isConnecting
                    ? t("iot.calibration.connect.connecting")
                    : t("iot.calibration.connect.action"),
                  isConnecting,
                  onConnect,
                )
          }
        >
          {wrongFamilyMessage !== null && (
            <Alert variant="destructive">
              <AlertDescription>{wrongFamilyMessage}</AlertDescription>
            </Alert>
          )}
          {isConnected && wrongFamilyMessage === null && renderIdentity()}
          {!isConnected && unsupportedReason !== null && (
            <Alert>
              <AlertDescription>{unsupportedReason}</AlertDescription>
            </Alert>
          )}
          {!isConnected && error !== null && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </CalibrationPortRow>
      </section>
    );
  }

  // Replies arrive deduplicated, so each is its own key. A device that streams can answer a
  // probe with kilobytes, so each is held to two lines and keeps the rest in its title.
  function renderReply(reply: string) {
    return (
      <span key={reply} title={reply} className="mt-1 line-clamp-2 break-all font-mono text-xs">
        {reply}
      </span>
    );
  }

  function renderDeclareButton(role: RigRole) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isPortActionBlocked}
        onClick={() => setDeclaring({ role })}
      >
        {t("iot.calibration.connect.roleDeclare")}
      </Button>
    );
  }

  function renderRetryButton(role: RigRole) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isPortActionBlocked}
        onClick={() => void rig.retryRole(role.role)}
      >
        {t("iot.calibration.connect.roleRetry")}
      </Button>
    );
  }

  // Only the revision the calibration names can stand in this role, so declaring another
  // instrument here could never satisfy it.
  function renderNamedUnanswered(role: RigRole, replies: string[]) {
    const named = role.named;
    const expectation =
      named?.name === undefined
        ? t("iot.calibration.connect.roleNamedUnreadable", { revision: named?.revision })
        : t("iot.calibration.connect.roleNamedUnanswered", {
            name: named.name,
            revision: named.revision,
          });

    return (
      <Alert variant="destructive">
        <AlertDescription className="space-y-2">
          <span className="block">{expectation}</span>
          {replies.length > 0 ? (
            replies.map(renderReply)
          ) : (
            <span className="block">{t("iot.calibration.connect.roleDeclarationSilent")}</span>
          )}
          {renderRetryButton(role)}
        </AlertDescription>
      </Alert>
    );
  }

  // The bench never writes a name onto a bench instrument, so the operator is the one who
  // says that a unit answering to another name is the one meant for this role.
  function renderRoleOutcome(role: RigRole) {
    const status = role.status;
    switch (status.kind) {
      case "idle":
        return role.named?.isLoading ? (
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            <Loader2 className="size-3 animate-spin" aria-hidden />
            {t("iot.calibration.connect.roleNamedLoading", { revision: role.named.revision })}
          </p>
        ) : null;
      case "connecting":
        return null;
      case "connected":
        return status.acceptedByOperator ? (
          <p className="text-muted-foreground text-xs">
            {t("iot.calibration.connect.roleAccepted")}
          </p>
        ) : null;
      case "nameMismatch":
        return (
          <Alert>
            <AlertDescription className="space-y-2">
              <span className="block">
                {t("iot.calibration.connect.roleOtherName", {
                  model: status.declaration?.name ?? status.model,
                  handshake: role.handshake,
                })}
              </span>
              <span className="block font-mono text-xs">{status.reply}</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPortActionBlocked}
                onClick={() => rig.acceptRole(role.role)}
              >
                {t("iot.calibration.connect.roleAccept")}
              </Button>
            </AlertDescription>
          </Alert>
        );
      case "mismatch":
        return (
          <Alert variant="destructive">
            <AlertDescription>
              {t("iot.calibration.connect.roleMismatch", {
                model: status.declaration?.name ?? status.model,
              })}
              <span className="mt-1 block font-mono text-xs">{status.reply}</span>
            </AlertDescription>
          </Alert>
        );
      // What the port answered is what an instrument is declared from, so the two sit together.
      case "unrecognised":
        return (
          <Alert variant="destructive">
            <AlertDescription className="space-y-2">
              <span className="block">{t("iot.calibration.connect.roleUnrecognised")}</span>
              {status.replies.map(renderReply)}
              {renderDeclareButton(role)}
            </AlertDescription>
          </Alert>
        );
      case "declarationsUnanswered":
        return (
          <Alert variant="destructive">
            <AlertDescription className="space-y-2">
              <span className="block">
                {status.declarations.length > 1
                  ? t("iot.calibration.connect.roleDeclarationsUnanswered")
                  : t("iot.calibration.connect.roleDeclarationUnanswered", {
                      name: status.declarations[0].latestRevision.name,
                    })}
              </span>
              {status.replies.length > 0 ? (
                status.replies.map(renderReply)
              ) : (
                <span className="block">{t("iot.calibration.connect.roleDeclarationSilent")}</span>
              )}
              <CalibrationDeclarationChoice
                declarations={status.declarations}
                disabled={isPortActionBlocked}
                onEdit={(saved) => setDeclaring({ role, saved })}
                onDeclareAnother={() => setDeclaring({ role })}
              />
            </AlertDescription>
          </Alert>
        );
      case "namedUnanswered":
        return renderNamedUnanswered(role, status.replies);
      case "failed":
        return (
          <Alert variant="destructive">
            <AlertDescription>
              {t("iot.calibration.connect.roleFailed")}
              <span className="mt-1 block font-mono text-xs">{status.message}</span>
            </AlertDescription>
          </Alert>
        );
    }
  }

  // Being needed is the default, so only an optional role says anything about it; what is
  // still missing is named once, under the list, where it blocks the run.
  function renderRole(role: RigRole) {
    const status = role.status;
    // A unit held for the operator's decision still has its port open.
    const holdsPort = status.kind === "connected" || status.kind === "nameMismatch";
    // Nothing on a port can be checked against a revision that has not been read yet.
    const isReadingNamed = role.named?.isLoading ?? false;
    // A declared instrument goes by the name its lab gave it, beside the lab that owns it.
    const detail =
      status.kind === "connected" ? (
        <>
          {renderDetail(
            t("iot.calibration.connect.roleConnected"),
            status.declaration?.name ?? status.model,
          )}
          {status.declaration !== undefined && (
            <span className="block">
              <CalibrationDeclaredOwner
                organizationId={status.declaration.organizationId}
                organizationName={status.declaration.organizationName}
              />
            </span>
          )}
        </>
      ) : (
        renderDetail(t("iot.calibration.connect.roleHandshake"), role.handshake)
      );

    return (
      <li key={role.role}>
        <CalibrationPortRow
          state={ROLE_STATE[status.kind]}
          title={role.role}
          detail={detail}
          note={role.required ? undefined : t("iot.calibration.connect.roleOptional")}
          action={
            holdsPort
              ? renderReleaseButton(() => void rig.disconnectRole(role.role))
              : renderPortButton(
                  status.kind === "connecting"
                    ? t("iot.calibration.connect.roleConnecting")
                    : t("iot.calibration.connect.roleAction"),
                  status.kind === "connecting",
                  () => void rig.connectRole(role.role),
                  isReadingNamed,
                )
          }
        >
          {renderRoleOutcome(role)}
        </CalibrationPortRow>
      </li>
    );
  }

  function renderBench() {
    if (rig.roles.length === 0) {
      return null;
    }

    return (
      <section className="space-y-2">
        <h3 id={benchHeadingId} className={SECTION_HEADING}>
          {t("iot.calibration.connect.roleHeading")}
        </h3>
        <p className="text-muted-foreground text-sm">{t("iot.calibration.connect.roleHint")}</p>
        <ul aria-labelledby={benchHeadingId} className="space-y-2">
          {rig.roles.map(renderRole)}
        </ul>
        {hasMissingRoles && (
          <p className="text-muted-foreground text-sm">
            {t("iot.calibration.connect.roleMissing")}{" "}
            <span className="font-mono">{missingRoleNames}</span>
          </p>
        )}
      </section>
    );
  }

  function closeDeclare() {
    setDeclaring(undefined);
  }

  function askRole(role: string, question: IdentityQuestion) {
    return rig.askRole(role, question);
  }

  function connectDeclared(role: string, declaration: BenchInstrumentDeclaration) {
    void rig.connectDeclaration(role, declaration);
  }

  return (
    <div className="space-y-6">
      {renderDevice()}
      {renderBench()}
      <CalibrationDeclareDialog
        // Mounted afresh for a saved declaration, so the form opens filled with it.
        key={
          declaring?.saved
            ? `${declaring.saved.id}:${declaring.saved.latestRevision.revision}`
            : "new"
        }
        role={declaring?.role}
        saved={declaring?.saved}
        onOpenChange={closeDeclare}
        ask={askRole}
        onDeclared={connectDeclared}
      />
    </div>
  );
}
