import { HttpModule } from "@nestjs/axios";
import { Module } from "@nestjs/common";

import { DatabricksModule } from "../common/modules/databricks/databricks.module";
import { DocsSourceService } from "./application/services/docs-source.service";
import { LibrarySearchService } from "./application/services/library-search.service";
import { LibrarySyncService, PAPER_LIST } from "./application/services/library-sync.service";
import { PaperSourceService } from "./application/services/paper-source.service";
import { paperList } from "./core/papers/paper-list";
import { LibraryRepository } from "./core/repositories/library.repository";

@Module({
  imports: [HttpModule, DatabricksModule],
  providers: [
    { provide: PAPER_LIST, useValue: paperList },
    LibraryRepository,
    DocsSourceService,
    PaperSourceService,
    LibrarySyncService,
    LibrarySearchService,
  ],
  exports: [LibrarySearchService],
})
export class LibraryModule {}
