import { Check, ChevronRight, Minus } from "lucide-react";

import { zAssistantAnswer } from "@repo/api/domains/assistant/assistant.schema";
import type { AssistantAnswer } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Spinner } from "@repo/ui/components/spinner";

type Step = Extract<AssistantAnswer[number], { type: "step" }>;

/**
 * Each kind once, where it first came up and as it last stood. Finding out what openJII can look up
 * tells nothing about the answer.
 */
const kindsOf = (steps: Step[]) => [
  ...new Map(
    steps.filter(({ code }) => code !== "operations").map((step) => [step.code, step]),
  ).values(),
];

/** What the assistant looked at: a line for each step while the answer arrives, then one that opens. */
export function Steps({ answer, isRunning }: { answer: AssistantAnswer; isRunning: boolean }) {
  const { t } = useTranslation("assistant");
  const steps = answer
    .filter((part): part is Step => part.type === "step")
    // A newer server can send a code that has no words here.
    .filter((part) => zAssistantAnswer.element.safeParse(part).success);
  const shown = isRunning ? steps : kindsOf(steps);
  if (shown.length === 0) return null;

  const list = (
    <ul className="flex flex-col gap-1">
      {shown.map(({ step, code, state }) => (
        <li key={step} className="flex items-center gap-1.5">
          {state === "finished" ? (
            <Check className="size-3.5 shrink-0" aria-hidden />
          ) : isRunning ? (
            <Spinner className="size-3.5 shrink-0 motion-reduce:animate-none" aria-hidden />
          ) : (
            <Minus className="size-3.5 shrink-0" aria-hidden />
          )}
          {t(`steps.${code}.${state}`)}
        </li>
      ))}
    </ul>
  );
  if (isRunning) return <div className="text-muted-foreground text-sm">{list}</div>;

  return (
    <details className="text-muted-foreground group text-sm">
      <summary className="focus-visible:ring-ring flex cursor-pointer list-none items-center gap-1.5 rounded-sm outline-none focus-visible:ring-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 shrink-0 group-open:rotate-90" aria-hidden />
        <span className="truncate group-open:hidden">
          {shown.map(({ code, state }) => t(`steps.${code}.${state}`)).join(" · ")}
        </span>
        <span className="hidden group-open:inline">{t("steps.title")}</span>
      </summary>
      <div className="pl-5 pt-1">{list}</div>
    </details>
  );
}
