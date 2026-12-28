import { isExperimentReadDenied } from "@/hooks/experiment/useExperimentAccess/experiment-access-query";
import { useExperimentAccess } from "@/hooks/experiment/useExperimentAccess/useExperimentAccess";

import type { AssistantPage } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

const PROMPTS = ["first", "second", "third"];

type Topic = AssistantPage["type"] | "anywhere";

interface PromptsProps {
  onChoose: (prompt: string, topic: Topic) => void;
}

/** Questions that fit the page, for the researcher to change and send. */
export function AssistantPrompts({
  page,
  onChoose,
}: PromptsProps & { page: AssistantPage | undefined }) {
  if (page?.type === "experiment") return <ExperimentPrompts id={page.id} onChoose={onChoose} />;
  return <Prompts topic={page?.type ?? "anywhere"} onChoose={onChoose} />;
}

/** Nothing can be answered about an experiment that the researcher may not open. */
function ExperimentPrompts({ id, onChoose }: PromptsProps & { id: string }) {
  const { error } = useExperimentAccess(id);
  const topic = isExperimentReadDenied(error) ? "anywhere" : "experiment";
  return <Prompts topic={topic} onChoose={onChoose} />;
}

function Prompts({ topic, onChoose }: PromptsProps & { topic: Topic }) {
  const { t } = useTranslation("assistant");
  return (
    <ul className="flex flex-col gap-2">
      {PROMPTS.map((prompt) => {
        const text = t(`prompts.${topic}.${prompt}`);
        return (
          <li key={prompt}>
            <Button
              variant="outline"
              className="h-auto w-full justify-start whitespace-normal px-3 py-2 text-left font-normal"
              onClick={() => onChoose(text, topic)}
            >
              {text}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
