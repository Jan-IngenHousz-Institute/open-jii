import { HttpException, Injectable, InternalServerErrorException } from "@nestjs/common";
import { z } from "zod";

import type {
  AssistantStepCode,
  AssistantStepGuide,
} from "@repo/api/domains/assistant/assistant.schema";
import { zListExperimentTablesToolOutput } from "@repo/api/domains/experiment/data/experiment-data.tools.schema";
import { zFetchItemType, zFetchToolOutput } from "@repo/api/domains/search/fetch.tools.schema";

import { AssistantAccessEnded } from "../../../common/modules/mcp/services/auth/session-authority";
import type { AssistantCaller } from "../../../common/modules/mcp/services/auth/session-authority";
import { publishSchema } from "../../../common/modules/mcp/services/catalogue/contract-operations";
import { AssistantOperations } from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import type { AssistantToolName } from "../../../common/modules/mcp/services/dispatch/assistant-operations";
import { OperationGuidance } from "../../../common/modules/mcp/services/dispatch/operation-guidance";
import { LibrarySearchService } from "../../../library/application/services/library-search.service";
import type { LibrarySearchResult } from "../../../library/application/services/library-search.service";
import type { FoundPassage, LibraryKind } from "../../../library/core/models/library.model";
import type { AnswerDraft } from "../../core/answer-draft";
import type { AnswerSources } from "../../core/answer-sources";
import {
  CHART_DESCRIPTION,
  chartFrom,
  chartProblem,
  chartQuery,
  holdsEveryRow,
  zChartInput,
  zFoundRows,
} from "../../core/chart";
import type { AnswerRequest, AnswerTool } from "../../core/ports/answer-model.port";
import { shorten } from "../../core/shorten";
import { tableList } from "../../core/table-list";
import type { AnswerChanges } from "./answer-changes.service";
import { ChangeRoutesService } from "./change-routes.service";
import { ResultSources } from "./result-sources";

/** What the model gets from one tool, with everything around the result itself. */
export const RESULT_MAX_BYTES = 24_000;
// The note, the number of the source and the names of the fields they are in need the rest.
const CONTENT_MAX_BYTES = RESULT_MAX_BYTES - 1_500;

/** Whom one answer is for. */
export interface AskedBy extends Pick<AnswerRequest, "turnId" | "userId" | "organizationId"> {
  caller: AssistantCaller;
}

export interface ResearchTool extends AnswerTool {
  step: (input: unknown) => AssistantStepCode;
  /** The guide this call will read, if it may. */
  guide?: (input: unknown) => AssistantStepGuide | undefined;
}

const CHARTS_MAX = 2;

const TOO_LARGE = "The answer is too large. Narrow the request or choose a smaller page.";

const TOO_MANY_ROWS =
  "The chart draws more rows than you can read here, so you get none of them. Read the averages or counts you want to name with experiments.queryExperimentData and the same filters.";

const zLibraryInput = z.strictObject({
  query: z.string().trim().min(1).max(500).describe("The question, or words from it"),
  kind: z
    .enum(["docs", "paper"])
    .optional()
    .describe("Only the openJII documentation, or only scientific papers"),
  limit: z.int().min(1).max(10).default(6).describe("Passages to return"),
});

const zOperationResult = z.object({ result: z.unknown() });
const zOperationName = z.object({ name: z.string() });

const STEPS = {
  search: "search",
  fetch: "item",
  list_experiments: "experiments",
  list_experiment_tables: "tables",
  read_experiment_rows: "measurements",
  find_operation: "operations",
  call_operation: "platform",
} as const satisfies Record<AssistantToolName, AssistantStepCode>;

const LIBRARY_STEPS = {
  docs: "docs",
  paper: "papers",
} as const satisfies Record<LibraryKind, AssistantStepCode>;

const WORDS_ONLY =
  "Only the words of the query were searched this time, not its meaning, so a passage that fits can be missing. Other words may find it.";

/** Runs what the model asks for as the researcher, and gives it what it may read next. */
@Injectable()
export class AnswerToolsService {
  constructor(
    private readonly operations: AssistantOperations,
    private readonly library: LibrarySearchService,
    private readonly routes: ChangeRoutesService,
  ) {}

  /**
   * The tools of one answer. They throw only when the answer has to end. `renew` says whether its
   * turn is still ours, and aborts the signal once it is not.
   */
  forAnswer(
    { caller, turnId, userId, organizationId }: AskedBy,
    sources: AnswerSources,
    draft: AnswerDraft,
    changes: AnswerChanges,
    signal: AbortSignal,
    renew: () => Promise<unknown>,
  ): ResearchTool[] {
    const results = new ResultSources(sources, (type, id) =>
      this.operations.use(caller, "fetch", { id, type }, signal),
    );
    const guarded = async (work: () => Promise<unknown>) => {
      try {
        return JSON.stringify(await work());
      } catch (error) {
        if (error instanceof AssistantAccessEnded || signal.aborted) throw error;
        const isWritten = error instanceof HttpException;
        return JSON.stringify({ error: isWritten ? error.message : "Internal server error" });
      }
    };

    const operations = this.operations.tools().map((tool) => ({
      ...tool,
      step: (input: unknown) => {
        const fetched = z.object({ type: zFetchItemType }).safeParse(input).data;
        return tool.name === "fetch" && fetched ? fetched.type : STEPS[tool.name];
      },
      run: (input: unknown) =>
        guarded(async () => {
          const change = tool.name === "call_operation" ? this.operations.changeIn(input) : null;
          if (change) return { result: await changes.make(change.name, change.input) };
          const answer = await this.operations.use(caller, tool.name, input, signal);
          const found =
            tool.name === "call_operation"
              ? this.routes.plainResult(
                  zOperationName.parse(input).name,
                  zOperationResult.parse(answer).result,
                )
              : answer;
          const { value, note } = fitting(tool.name, found);
          changes.noteRead(tool.name, input, value);
          return { ...note, ...(await results.cite(tool.name, input, found, value)) };
        }),
    }));

    let charts = 0;
    return [
      ...operations,
      {
        name: "draw_chart",
        description: CHART_DESCRIPTION,
        inputSchema: publishSchema(zChartInput, "input"),
        step: () => "chart",
        run: (input) =>
          guarded(async () => {
            if (charts === CHARTS_MAX) {
              throw new OperationGuidance(400, `This answer has ${CHARTS_MAX} charts already.`);
            }
            const { experimentId, chart } = chartFrom(input);
            const query = chartQuery(experimentId, chart);
            const answer = await this.operations.use(caller, "call_operation", query, signal);
            const table = zOperationResult.parse(answer).result;
            const found = zFoundRows.parse(table);
            const problem = chartProblem(chart, found);
            if (problem) throw new OperationGuidance(400, problem);

            const { value, note } = fitting("call_operation", table);
            const { source, result } = await results.cite("call_operation", query, table, value);
            signal.throwIfAborted();
            if (!source) throw new OperationGuidance(404, "The experiment cannot be opened.");
            draft.addChart({ experimentId, chart, source });
            charts += 1;
            return {
              drawn: "The researcher sees this chart. It is not saved.",
              source,
              // From a part it would describe another chart than the one that is drawn.
              ...(note || !holdsEveryRow(found) ? { shortened: TOO_MANY_ROWS } : { result }),
            };
          }),
      },
      {
        name: "search_library",
        description:
          "Searches the openJII documentation and the scientific papers approved for openJII. " +
          "Returns the passages that fit best, each with its title, heading and text. Use it for " +
          "how openJII works and for questions about methods and science. It returns its best " +
          "matches even when nothing in the library answers the question.",
        inputSchema: z.toJSONSchema(zLibraryInput, { io: "input" }),
        step: (input) => {
          const { kind } = z.object({ kind: zLibraryInput.shape.kind }).safeParse(input).data ?? {};
          return kind ? LIBRARY_STEPS[kind] : "library";
        },
        run: (input) =>
          guarded(async () => {
            const { query, ...options } = libraryInput(input);
            await this.operations.requireAccess(caller);
            // Last, because the question leaves openJII to be searched by its meaning.
            await renew();
            signal.throwIfAborted();
            const tags = { turnId, userId, organizationId };
            const found = await this.library.search(query, { ...options, signal, tags });
            signal.throwIfAborted();
            if (found.isFailure()) {
              throw new InternalServerErrorException("The library cannot be searched right now.");
            }
            return citedPassages(found.value, sources);
          }),
      },
    ];
  }
}

function libraryInput(input: unknown) {
  const parsed = zLibraryInput.safeParse(input);
  if (parsed.success) return parsed.data;
  throw new OperationGuidance(400, "Invalid input. Check it against the tool's schema.");
}

/** Whole passages, best first, as many as fit. */
function citedPassages(
  { passages: found, wordsOnly }: LibrarySearchResult,
  sources: AnswerSources,
) {
  const passages = found.map(passageSource);
  let shown = passages.length;
  while (sizeOf(passages.slice(0, shown)) > CONTENT_MAX_BYTES) shown -= 1;
  const cited = passages
    .slice(0, shown)
    .map((source) => ({ source: sources.add(source), ...source }));
  return {
    ...(shown < found.length && {
      shortened: `These are the first ${shown} of ${found.length} passages. To read the others, ask a narrower question.`,
    }),
    ...(wordsOnly && { incomplete: WORDS_ONLY }),
    result: { passages: cited },
  };
}

function passageSource({ kind, title, heading, link, text, citation }: FoundPassage) {
  const passage = { title, heading, url: link, passage: text };
  if (kind === "docs" || !citation) return { kind: "docs", ...passage } as const;
  const { authors, year, licence } = citation;
  return { kind: "paper", ...passage, authors, year, licence } as const;
}

const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

/** The result as the model may read it, with a note when that is only a part. */
function fitting(
  tool: AssistantToolName,
  result: unknown,
): { value: unknown; note?: { shortened: string } } {
  const item = tool === "fetch" ? zFetchToolOutput.safeParse(result).data : undefined;
  if (item) return { value: withShorterContent(item) };
  if (tool === "list_experiment_tables") {
    const list = tableList(zListExperimentTablesToolOutput.parse(result).tables, CONTENT_MAX_BYTES);
    if (list) return list;
  }

  const short = shorten(result, CONTENT_MAX_BYTES);
  if (!short) throw new OperationGuidance(413, TOO_LARGE);
  if (short.leftOut.length === 0) return { value: short.value };
  const advice =
    tool === "read_experiment_rows"
      ? "To read the rest, name only the columns you need, add filters, or start again with a smaller pageSize. The next page skips the rows left out here."
      : "To read the rest, ask for fewer fields, a smaller page or a narrower filter.";
  const parts = ["This is only a part of the result.", ...short.leftOut];
  parts.push("Do not calculate totals or averages from it.", advice);
  return { value: short.value, note: { shortened: parts.join(" ") } };
}

/** A shorter part of the item's content, which `fetch` can continue as it does any other part. */
function withShorterContent(item: z.infer<typeof zFetchToolOutput>) {
  if (sizeOf(item) <= CONTENT_MAX_BYTES) return item;

  const { content, offset, length } = item;
  const room = CONTENT_MAX_BYTES - sizeOf({ ...item, content: "", nextOffset: length });
  // Too little to be worth reading, and it would take a great many parts.
  if (room < 1_000) throw new OperationGuidance(413, TOO_LARGE);
  let end = content.length;
  for (;;) {
    const size = sizeOf(content.slice(0, end));
    if (size <= room) break;
    end = Math.floor((end * room * 0.98) / size);
    // Both halves of a character stay in one part.
    if (/[\uD800-\uDBFF]/.test(content[end - 1])) end -= 1;
  }
  return { ...item, content: content.slice(0, end), nextOffset: offset + end };
}
