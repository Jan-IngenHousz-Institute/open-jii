import type { AssistantAnswer } from "@repo/api/domains/assistant/assistant.schema";

import { ChangePart } from "./change-part";
import { ChartPart } from "./chart-part";
import { MemoryPart } from "./memory-part";
import { TextPart } from "./text-part";

interface AnswerPartProps {
  part: AssistantAnswer[number];
  turnId: string;
  /** Whether more of this part is still to come. */
  isGrowing: boolean;
}

/** One part of an answer, where it stands in it. Each kind has its own file beside this one. */
export function AnswerPart({ part, turnId, isGrowing }: AnswerPartProps) {
  switch (part.type) {
    case "text":
      return <TextPart text={part.text} isGrowing={isGrowing} />;
    case "memory":
      return <MemoryPart part={part} />;
    case "change":
      return <ChangePart part={part} />;
    case "chart":
      return <ChartPart part={part} turnId={turnId} />;
    // A tab opened before a deploy can also hold a kind it does not know.
    default:
      return null;
  }
}
