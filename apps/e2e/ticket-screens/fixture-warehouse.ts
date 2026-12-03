import type { Page } from "@playwright/test";

import { FixtureQuery } from "./fixture-query.ts";
import type { FixtureTable } from "./fixture-tables.ts";
import type { Fixture, Resolvable } from "./fixture.ts";
import { resolve } from "./fixture.ts";

/** Serves one experiment's data routes from fixture tables instead of the warehouse. */
export class FixtureWarehouse implements Fixture {
  private readonly query: FixtureQuery;

  constructor(
    private readonly experiment: Resolvable,
    tables: readonly FixtureTable[],
  ) {
    this.query = new FixtureQuery(tables);
  }

  async install(page: Page): Promise<void> {
    const prefix = `/api/v1/experiments/${await resolve(this.experiment)}`;

    await page.route(
      (url) => url.pathname.startsWith(`${prefix}/`),
      async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname.slice(prefix.length);
        // Uploads post multipart form data, which is not JSON.
        const isDataQuery = request.method() === "POST" && path === "/data/query";
        const body: unknown = isDataQuery ? request.postDataJSON() : undefined;
        const answer = this.query.answer(path, url.searchParams, body);
        if (answer === null) {
          await route.fallback();
          return;
        }
        await route.fulfill({ status: answer.status, json: answer.body });
      },
    );
  }
}
