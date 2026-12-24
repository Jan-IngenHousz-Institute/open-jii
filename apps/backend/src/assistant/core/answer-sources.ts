import { isDeepStrictEqual } from "node:util";

import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";

/** Everything one answer may cite. The model marks a claim with the number a source came with. */
export class AnswerSources {
  private readonly known: AssistantSource[] = [];

  /** The number to give the model with the source. */
  add(source: AssistantSource): number {
    const index = this.known.findIndex((known) => isDeepStrictEqual(known, source));
    return index === -1 ? this.known.push(source) : index + 1;
  }

  find(number: number): AssistantSource | undefined {
    return this.known[number - 1];
  }
}
