import { ASSISTANT_MARKS } from "@repo/api/domains/assistant/assistant-answer";

import { AssistantMarkdown } from "../assistant-markdown";
import { settledMarkdown } from "../settled-markdown";

interface TextPartProps {
  text: string;
  /** Whether more of this text is still to come. */
  isGrowing: boolean;
}

export function TextPart({ text, isGrowing }: TextPartProps) {
  const settled = isGrowing ? settledMarkdown(text) : text;
  // With a space before it, a mark never becomes the end of an address.
  return <AssistantMarkdown text={settled.replace(ASSISTANT_MARKS, " $&")} />;
}
