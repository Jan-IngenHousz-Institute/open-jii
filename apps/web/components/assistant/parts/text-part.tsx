import { ASSISTANT_MARKS } from "@repo/api/domains/assistant/assistant-answer";

import { AssistantMarkdown } from "../assistant-markdown";
import { settledMarkdown } from "../settled-markdown";

const MARKS = new RegExp(` ?${ASSISTANT_MARKS.source}`, "g");

interface TextPartProps {
  text: string;
  /** Whether more of this text is still to come. */
  isGrowing: boolean;
}

export function TextPart({ text, isGrowing }: TextPartProps) {
  const settled = isGrowing ? settledMarkdown(text) : text;
  return <AssistantMarkdown text={settled.replace(MARKS, "")} />;
}
