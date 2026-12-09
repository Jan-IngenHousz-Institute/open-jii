"use client";

import type { CreateExperimentBody } from "@repo/api/domains/experiment/experiment.schema";
import type { WizardStepProps } from "@repo/ui/components/wizard-form";

import { NewExperimentLocationsCard } from "../new-experiment-locations-card";
import { FormStep } from "./form-step";

const CARDS = [NewExperimentLocationsCard];

export function LocationsStep(props: WizardStepProps<CreateExperimentBody>) {
  return <FormStep {...props} cards={CARDS} />;
}
