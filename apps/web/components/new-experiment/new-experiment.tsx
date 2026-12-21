"use client";

import { useLeaveGuard } from "@/components/navigation/list-departure/list-departure";
import { useAttachWorkbook } from "@/hooks/experiment/useAttachWorkbook/useAttachWorkbook";
import { useExperimentCreate } from "@/hooks/experiment/useExperimentCreate/useExperimentCreate";
import { useLocale } from "@/hooks/useLocale";
import { useWorkbookSourceMessage } from "@/hooks/workbook/useWorkbookSourceMessage";
import { useRouter } from "next/navigation";
import { useCallback, useState, useEffect, useMemo, useRef } from "react";

import type { CreateExperimentBody } from "@repo/api/domains/experiment/experiment.schema";
import { zExperimentVisibility } from "@repo/api/domains/experiment/experiment.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { WizardForm } from "@repo/ui/components/wizard-form";
import type { WizardStep } from "@repo/ui/components/wizard-form";
import { toast } from "@repo/ui/hooks/use-toast";

import { DetailsStep } from "./steps/details-step";
import { detailsSchema, locationsSchema, membersVisibilitySchema } from "./steps/form-step";
import { LocationsStep } from "./steps/locations-step";
import { MembersVisibilityStep } from "./steps/members-visibility-step";
import { ReviewStep, reviewSchema } from "./steps/review-step/review-step";

export function NewExperimentForm() {
  const router = useRouter();
  const { t } = useTranslation();
  const locale = useLocale();
  const [hasTyped, setHasTyped] = useState(false);
  const [isFormDirty, setIsFormDirty] = useState(false);
  const hasFormData = hasTyped || isFormDirty;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showDialog, setShowDialog] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<(() => void) | null>(null);

  // Wizard steps
  const steps: WizardStep<CreateExperimentBody>[] = useMemo(
    () => [
      {
        title: t("experiments.detailsTitle"),
        description: t("experiments.detailsDescription"),
        validationSchema: detailsSchema,
        component: DetailsStep,
      },
      {
        title: t("experiments.collaboratorsVisibilityTitle"),
        description: t("experiments.collaboratorsVisibilityDescription"),
        validationSchema: membersVisibilitySchema,
        component: MembersVisibilityStep,
      },
      {
        title: t("experiments.locationsTitle"),
        description: t("experiments.locationsDescription"),
        validationSchema: locationsSchema,
        component: LocationsStep,
      },
      {
        title: t("experiments.reviewTitle"),
        description: t("experiments.reviewDescription"),
        validationSchema: reviewSchema,
        component: ReviewStep,
      },
    ],
    [t],
  );

  const pendingWorkbookId = useRef<string | undefined>(undefined);
  const sourceMessage = useWorkbookSourceMessage();
  const attachWorkbook = useAttachWorkbook();

  const { mutate: createExperiment, isPending } = useExperimentCreate({
    onSuccess: (experimentId: string) => {
      // If a workbook was selected, attach it to create a version snapshot
      if (pendingWorkbookId.current) {
        attachWorkbook.mutate(
          { id: experimentId, workbookId: pendingWorkbookId.current },
          {
            onSettled: (_data, error) => {
              setIsSubmitting(true);
              const description = sourceMessage(error);
              if (description) {
                toast({
                  title: t("experiments.experimentCreated"),
                  description,
                  variant: "destructive",
                });
              } else {
                toast({ description: t("experiments.experimentCreated") });
              }
              router.push(`/${locale}/platform/experiments/${experimentId}`);
            },
          },
        );
      } else {
        setIsSubmitting(true);
        toast({ description: t("experiments.experimentCreated") });
        router.push(`/${locale}/platform/experiments/${experimentId}`);
      }
    },
  });

  function onSubmit(data: CreateExperimentBody) {
    setIsSubmitting(true);
    pendingWorkbookId.current = data.workbookId ?? undefined;
    // Embargo is private-only: never send it on a public experiment (visibility
    // defaults to public), otherwise the create body validation rejects it.
    // The card only surfaces the embargo editor in the private branch, but its
    // default-90-day effect can still leave a stale value on the form.
    const payload = data.visibility === "private" ? data : { ...data, embargoUntil: undefined };
    createExperiment(payload, { onError: () => setIsSubmitting(false) });
  }

  // Track if user has entered any data
  const handleFormChange = () => {
    if (!hasTyped) {
      setHasTyped(true);
    }
  };

  // Block navigation when there are unsaved changes
  useEffect(() => {
    if (!hasFormData || isSubmitting) return;

    // Intercept internal Next.js link clicks
    const handleLinkClick = (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }

      const target = e.target as HTMLElement;
      const link = target.closest("a");
      // Same-document controls such as Leaflet's zoom anchors do not leave the form.
      const staysOnCurrentDocument =
        link?.pathname === window.location.pathname && link.search === window.location.search;

      if (
        link?.href &&
        !link.target &&
        link.origin === window.location.origin &&
        !staysOnCurrentDocument
      ) {
        e.preventDefault();
        e.stopPropagation();

        const href = link.pathname + link.search + link.hash;
        setPendingNavigation(() => () => {
          router.push(href);
        });
        setShowDialog(true);
      }
    };

    // Warn only on tab close or page refresh
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (showDialog) return;
      e.preventDefault();
      e.returnValue = "";
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    document.addEventListener("click", handleLinkClick, true);

    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload);
      document.removeEventListener("click", handleLinkClick, true);
    };
  }, [hasFormData, isSubmitting, showDialog, router]);

  const leaveGuard = useCallback((leave: () => void) => {
    setPendingNavigation(() => leave);
    setShowDialog(true);
  }, []);
  useLeaveGuard(hasFormData && !isSubmitting ? leaveGuard : null);

  const handleCancelNavigation = () => {
    setShowDialog(false);
    setPendingNavigation(null);
  };

  const handleConfirmNavigation = () => {
    setShowDialog(false);
    if (pendingNavigation) {
      pendingNavigation();
      setPendingNavigation(null);
    }
  };

  return (
    <>
      <div onChange={handleFormChange} onInput={handleFormChange}>
        <WizardForm<CreateExperimentBody>
          steps={steps}
          defaultValues={{
            name: "",
            description: "",
            visibility: zExperimentVisibility.enum.public,
            members: [],
            locations: [],
          }}
          onSubmit={onSubmit}
          isSubmitting={isPending}
          onDirtyChange={setIsFormDirty}
          showStepIndicator={true}
          showStepTitles={true}
        />
      </div>

      <Dialog open={showDialog} onOpenChange={handleCancelNavigation}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("experiments.unsavedChangesTitle")}</DialogTitle>
            <DialogDescription>{t("experiments.unsavedChangesMessage")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={handleCancelNavigation}>
              {t("experiments.unsavedStay")}
            </Button>
            <Button variant="destructive" onClick={handleConfirmNavigation}>
              {t("experiments.unsavedLeave")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
