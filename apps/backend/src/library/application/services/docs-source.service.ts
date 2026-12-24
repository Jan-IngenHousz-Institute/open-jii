import { HttpService } from "@nestjs/axios";
import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";

import { answerLimits } from "../../../common/utils/answer-limits";
import { getAxiosErrorMessage } from "../../../common/utils/axios-error";
import { AppError, tryCatch } from "../../../common/utils/fp-utils";
import type { Result } from "../../../common/utils/fp-utils";
import type { LibraryDocument, Passage } from "../../core/models/library.model";
import { toPassages } from "../../core/passages";

const TIMEOUT_MS = 30_000;

// Postgres cannot store a NUL character.
const zText = z.string().refine((text) => !text.includes("\0"));

// apps/docs/lib/library.ts writes this file.
const zDocsFile = z.object({
  pages: z
    .array(
      z.object({
        url: z.url({ protocol: /^https?$/ }),
        title: zText.min(1),
        description: zText.nullable(),
        sections: z.array(
          z.object({
            heading: zText.nullable(),
            anchor: z.string().nullable(),
            text: zText,
          }),
        ),
      }),
    )
    .min(1)
    .refine((pages) => new Set(pages.map(({ url }) => pathOf(url))).size === pages.length, {
      message: "A page is listed twice",
    }),
});

function pathOf(url: string): string {
  return new URL(url).pathname;
}

export interface DocsPage {
  document: LibraryDocument;
  passages: Passage[];
}

@Injectable()
export class DocsSourceService {
  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  /** Every page, or a failure: one broken page refuses the whole file. */
  async readPages(): Promise<Result<DocsPage[]>> {
    return tryCatch(
      async () => {
        const address = this.configService.getOrThrow<string>("library.docsUrl");
        const { origin } = new URL(address);
        const response = await this.httpService.axiosRef.get<unknown>(
          address,
          answerLimits(TIMEOUT_MS),
        );
        return zDocsFile.parse(response.data).pages.map((page) => {
          // The path is the key, so a new docs address updates the pages instead of replacing them.
          const key = pathOf(page.url);
          const url = origin + key;
          // Also refuses credentials, a query and a fragment.
          if (new URL(page.url).href !== url) throw new Error(`${key} is not on ${origin}`);

          const intro = { heading: null, anchor: null, text: page.description ?? "" };
          const passages = toPassages([intro, ...page.sections], url);
          if (passages.length === 0) throw new Error(`${key} has no text`);
          return {
            document: { kind: "docs" as const, key, title: page.title, url, citation: null },
            passages,
          };
        });
      },
      (error) =>
        AppError.internal(
          error instanceof z.ZodError
            ? `The docs file is invalid at ${error.issues[0].path.join(".")}`
            : `The docs file could not be read: ${getAxiosErrorMessage(error)}`,
        ),
    );
  }
}
