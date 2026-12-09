"use client";

import type { CreateExperimentBody } from "@repo/api/domains/experiment/experiment.schema";
import type { WizardStepProps } from "@repo/ui/components/wizard-form";

import { NewExperimentMembersCard } from "../new-experiment-members-card";
import { NewExperimentVisibilityCard } from "../new-experiment-visibility-card";
import { FormStep } from "./form-step";

const CARDS = [NewExperimentMembersCard, NewExperimentVisibilityCard];

export function MembersVisibilityStep(props: WizardStepProps<CreateExperimentBody>) {
  return <FormStep {...props} cards={CARDS} />;
}
