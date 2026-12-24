"use client";

import { useAutosaveStatus } from "@/components/shared/autosave/autosave-status-context";
import { calibrationDefinitionsQuery } from "@/hooks/iot/useAllCalibrationDefinitions/calibration-definitions-query";
import { useCreateCalibrationDefinition } from "@/hooks/iot/useCreateCalibrationDefinition/useCreateCalibrationDefinition";
import { useMyOrganizations } from "@/hooks/organization/useMyOrganizations/useMyOrganizations";
import { useLocale } from "@/hooks/useLocale";
import { orpc } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { describeApiError } from "~/util/apiError";

import { rigDeclarationRefs } from "@repo/api/domains/iot/calibration/iot-calibration-procedure.schema";
import type { CalibrationDefinitionDetail } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { toast } from "@repo/ui/hooks/use-toast";

import { withoutDeclarations } from "./procedure-edits";
import { copyOfName } from "./starter-definition";

interface CalibrationDuplicateActionProps {
  definition: CalibrationDefinitionDetail;
}

/**
 * The route to a definition of one's own: a run freezes the one it recorded, and someone
 * else's can be read but not changed. The copy lands in the caller's personal workspace,
 * unless its rig names declared instruments: a member of the source's organization copies
 * into that organization, where they stay readable, and anyone else gets roles that keep
 * only their handshakes.
 */
export function CalibrationDuplicateAction({ definition }: CalibrationDuplicateActionProps) {
  const { t } = useTranslation("iot");
  const locale = useLocale();
  const router = useRouter();

  const queryClient = useQueryClient();
  const autosave = useAutosaveStatus();
  // The copy is made from what is saved, so an edit that has not saved would be left out.
  const hasUnsavedEdit = autosave?.hasUnsavedChanges ?? false;
  // An edit taken back to the saved value while a save is landing leaves that save to change it.
  const isSaving = autosave?.status === "saving";

  const declaredRoles = rigDeclarationRefs(definition.captureProcedure).map(({ role }) => role);
  const hasDeclaredRoles = declaredRoles.length > 0;
  const memberships = useMyOrganizations({ enabled: hasDeclaredRoles });
  const isReadingMemberships = hasDeclaredRoles && memberships.isPending;
  const sourceMembership = (memberships.data ?? []).find(
    (organization) => organization.id === definition.organizationId,
  );
  const copiesIntoSource = hasDeclaredRoles && sourceMembership !== undefined;
  const dropsDeclarations = hasDeclaredRoles && sourceMembership === undefined;
  const { mutate: create } = useCreateCalibrationDefinition({
    onSuccess: (created) => {
      router.push(`/${locale}/platform/calibrations/${created.id}`);
    },
  });
  // Spans the names fetch as well as the create, which a mutation's isPending does not.
  const [isDuplicating, setIsDuplicating] = useState(false);

  function showError(error: unknown) {
    toast({
      title: t("iot.calibration.detail.duplicateError"),
      description: describeApiError(error, t, locale).text,
      variant: "destructive",
    });
  }

  async function handleDuplicate() {
    setIsDuplicating(true);

    // Fetched on demand: the names in use matter for the copy's name and nothing else here.
    let taken: string[];
    try {
      const definitions = await queryClient.fetchQuery(calibrationDefinitionsQuery(orpc));
      taken = definitions.map((candidate) => candidate.name);
    } catch (error) {
      showError(error);
      setIsDuplicating(false);
      return;
    }

    create(
      {
        family: definition.family,
        name: copyOfName(definition.name, taken),
        captureProcedure: dropsDeclarations
          ? withoutDeclarations(definition.captureProcedure)
          : definition.captureProcedure,
        ...(copiesIntoSource ? { organizationId: sourceMembership.id } : {}),
        script: definition.script,
        outputSchema: definition.outputSchema,
        visibility: "private",
        ...(definition.description === null ? {} : { description: definition.description }),
        ...(definition.minFirmwareVersion === null
          ? {}
          : { minFirmwareVersion: definition.minFirmwareVersion }),
        ...(definition.maxFirmwareVersion === null
          ? {}
          : { maxFirmwareVersion: definition.maxFirmwareVersion }),
      },
      {
        onSuccess: () => {
          if (dropsDeclarations) {
            toast({
              description: t("iot.calibration.detail.duplicateWithoutDeclarations", {
                roles: declaredRoles.join(", "),
              }),
            });
          }
        },
        onError: showError,
        onSettled: () => {
          setIsDuplicating(false);
        },
      },
    );
  }

  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => void handleDuplicate()}
      disabled={isDuplicating || hasUnsavedEdit || isSaving || isReadingMemberships}
    >
      <Copy className="mr-2 h-4 w-4" />
      {t("iot.calibration.detail.duplicate")}
    </Button>
  );
}
