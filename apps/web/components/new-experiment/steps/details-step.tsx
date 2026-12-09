"use client";

import type { CreateExperimentBody } from "@repo/api/domains/experiment/experiment.schema";
import type { WizardStepProps } from "@repo/ui/components/wizard-form";

import { NewExperimentDetailsCard } from "../new-experiment-details-card";
import { FormStep } from "./form-step";

const CARDS = [NewExperimentDetailsCard];

export function DetailsStep(props: WizardStepProps<CreateExperimentBody>) {
  return <FormStep {...props} cards={CARDS} />;
}
