import { Injectable } from "@nestjs/common";
import { z } from "zod";

import { AppError, failure, success } from "../../../common/utils/fp-utils";
import { guideInstructions } from "../../core/guide-instructions";
import type { ResearchTool } from "./answer-tools.service";
import { AssistantGuidesService } from "./assistant-guides.service";

const READS_MAX = 3;
const VERSION_LENGTH = 12;

const zGuideInput = z.strictObject({
  name: z.string().describe("The guide's name, exactly as in the list of guides"),
  reference: z
    .string()
    .optional()
    .describe(
      "Only for a reference that the guide links: its path exactly as in the link, such as references/schedules.md",
    ),
});

/** Lets one answer read JII's method guides. */
@Injectable()
export class AnswerGuidesService {
  readonly instructions: string;

  constructor(private readonly guides: AssistantGuidesService) {
    this.instructions = guideInstructions(guides.list());
  }

  tool(): ResearchTool {
    let reads = 0;
    const find = (input: unknown) => {
      if (reads === READS_MAX) {
        return failure(
          AppError.badRequest(
            `You have read ${READS_MAX} guide texts, which is the most for one answer. Answer with what you have.`,
          ),
        );
      }
      const parsed = zGuideInput.safeParse(input);
      if (!parsed.success) {
        return failure(AppError.badRequest("Invalid input. Check it against the tool's schema."));
      }
      const { name, reference } = parsed.data;
      const found = this.guides.read(name, reference);
      return found.isFailure() ? found : success({ ...found.value, name, reference });
    };

    return {
      name: "read_guide",
      description:
        "Reads one of JII's method guides, or one reference that a guide links. A guide says how " +
        "to work with an instrument, a workbook, a macro or data.",
      inputSchema: z.toJSONSchema(zGuideInput, { io: "input" }),
      step: () => "guide",
      guide: (input) => {
        const found = find(input);
        if (found.isFailure()) return undefined;
        const { name, hash } = found.value;
        return { name, version: hash.slice(0, VERSION_LENGTH) };
      },
      run: (input) => {
        const found = find(input);
        if (found.isFailure()) {
          return Promise.resolve(JSON.stringify({ error: found.error.message }));
        }
        reads += 1;
        const { name, reference, text } = found.value;
        return Promise.resolve(JSON.stringify({ guide: name, reference, text }));
      },
    };
  }
}
