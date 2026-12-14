import { HttpService } from "@nestjs/axios";
import { CACHE_MANAGER } from "@nestjs/cache-manager";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { isAxiosError } from "axios";
import type { Cache } from "cache-manager";

import type { RorOrganization } from "@repo/api/domains/ror/ror.schema";

import { getAxiosErrorMessage } from "../../../../utils/axios-error";
import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, Result, failure, success } from "../../../../utils/fp-utils";
import type { RorRecord, RorRecordPayload, RorSearchPayload } from "./organizations.types";
import { toRorOrganization } from "./to-ror-organization";

const ROR_API = "https://api.ror.org/v2/organizations";
const USER_AGENT = "openJII";
const REQUEST_TIMEOUT_MS = 5000;
const MAX_RESULTS = 10;

/**
 * ROR registration for client IDs is paused and its anonymous limit is shared by every
 * caller behind our egress address, so answers are cached and a failed question is not
 * asked again for a while.
 */
const SEARCH_TTL_MS = 60 * 60 * 1000;
const RECORD_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 30 * 1000;
const SEARCH_PREFIX = "ror-search:";
const SEARCH_FAILED_PREFIX = "ror-search-failed:";
const RECORD_PREFIX = "ror-record:";
const RECORD_FAILED_PREFIX = "ror-record-failed:";

// Elasticsearch's reserved characters, which ROR refuses to parse when left bare.
const RESERVED_CHARACTERS = /[+\-=&|><!(){}[\]^"~*?:\\/]/g;

export function escapeRorQuery(text: string): string {
  return text.replace(RESERVED_CHARACTERS, "\\$&");
}

const PREFIX_WORD = /^[\p{L}\p{N}]{2,}$/u;

/**
 * ROR matches whole words, so a plain last word is also sent as a prefix: "wagen" asks
 * `wagen wagen*`. The exact form stays in the query so an exact match still ranks first.
 */
export function rorSearchQuery(text: string): string {
  const escaped = escapeRorQuery(text);
  const lastWord = text.split(/\s+/).at(-1) ?? "";
  return PREFIX_WORD.test(lastWord) ? `${escaped} ${lastWord}*` : escaped;
}

/** A record ROR does not know is cached as `null`, so a 404 is an answer and not a failure. */
interface CachedRecord {
  record: RorRecord | null;
}

@Injectable()
export class RorOrganizationsService {
  private readonly logger = new Logger(RorOrganizationsService.name);
  /** Per request; a field so a spec can shorten it without fake timers. */
  requestTimeoutMs = REQUEST_TIMEOUT_MS;

  constructor(
    private readonly httpService: HttpService,
    @Inject(CACHE_MANAGER)
    private readonly cache: Cache,
  ) {}

  async search(text: string): Promise<Result<RorOrganization[]>> {
    // Lower-cased so a capital AND, OR or NOT in a name is a word, not an operator.
    const query = text.trim().toLowerCase();

    const cached = await this.readCache<RorOrganization[]>(`${SEARCH_PREFIX}${query}`);
    if (cached) {
      return success(cached);
    }
    if (await this.readCache<true>(`${SEARCH_FAILED_PREFIX}${query}`)) {
      return failure(this.unavailable());
    }

    let items: RorRecordPayload[] = [];
    let refusal: string | undefined;
    try {
      const response = await this.httpService.axiosRef.get<RorSearchPayload>(ROR_API, {
        params: { query: rorSearchQuery(query) },
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        timeout: this.requestTimeoutMs,
      });
      // ROR answers a query it cannot parse with 200 and `errors` in place of `items`.
      if (response.data.errors && !response.data.items) {
        refusal = JSON.stringify(response.data.errors);
      } else {
        items = (response.data.items ?? []).slice(0, MAX_RESULTS);
      }
    } catch (error) {
      if (!(isAxiosError(error) && error.response?.status === 400)) {
        this.logger.error({
          msg: "ROR search failed",
          operation: "searchRor",
          query,
          error: getAxiosErrorMessage(error),
        });
        await this.writeCache(`${SEARCH_FAILED_PREFIX}${query}`, true, FAILURE_TTL_MS);
        return failure(this.unavailable());
      }
      refusal = getAxiosErrorMessage(error);
    }

    if (refusal !== undefined) {
      this.logger.warn({
        msg: "ROR refused a search, answering it as no results",
        operation: "searchRor",
        query,
        error: refusal,
      });
      await this.writeCache(`${SEARCH_PREFIX}${query}`, [], SEARCH_TTL_MS);
      return success([]);
    }

    const records: RorRecord[] = items.map((item) => ({
      organization: toRorOrganization(item),
      status: item.status ?? "active",
    }));
    // A link reads the record the dialog showed, without asking ROR again.
    for (const record of records) {
      await this.writeCache(
        `${RECORD_PREFIX}${record.organization.rorId}`,
        { record },
        RECORD_TTL_MS,
      );
    }
    const organizations = records.map((record) => record.organization);
    await this.writeCache(`${SEARCH_PREFIX}${query}`, organizations, SEARCH_TTL_MS);
    return success(organizations);
  }

  async getRecord(rorId: string): Promise<Result<RorRecord>> {
    const cached = await this.readCache<CachedRecord>(`${RECORD_PREFIX}${rorId}`);
    if (cached) {
      return this.found(cached.record, rorId);
    }
    if (await this.readCache<true>(`${RECORD_FAILED_PREFIX}${rorId}`)) {
      return failure(this.unavailable());
    }

    try {
      const response = await this.httpService.axiosRef.get<RorRecordPayload>(
        `${ROR_API}/${encodeURIComponent(rorId)}`,
        {
          headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
          timeout: this.requestTimeoutMs,
        },
      );
      const record: RorRecord = {
        organization: toRorOrganization(response.data),
        status: response.data.status ?? "unknown",
      };
      await this.writeCache(`${RECORD_PREFIX}${rorId}`, { record }, RECORD_TTL_MS);
      return success(record);
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 404) {
        await this.writeCache(`${RECORD_PREFIX}${rorId}`, { record: null }, RECORD_TTL_MS);
        return this.found(null, rorId);
      }

      this.logger.error({
        msg: "ROR record read failed",
        operation: "getRorRecord",
        rorId,
        error: getAxiosErrorMessage(error),
      });
      await this.writeCache(`${RECORD_FAILED_PREFIX}${rorId}`, true, FAILURE_TTL_MS);
      return failure(this.unavailable());
    }
  }

  private found(record: RorRecord | null, rorId: string): Result<RorRecord> {
    return record
      ? success(record)
      : failure(AppError.notFound(`ROR has no record ${rorId}`, ErrorCodes.ROR_RECORD_NOT_FOUND));
  }

  private unavailable(): AppError {
    return AppError.unavailable("ROR could not be reached", ErrorCodes.ROR_UNAVAILABLE);
  }

  /** A cache outage degrades to a miss rather than failing the request. */
  private async readCache<T>(key: string): Promise<T | undefined> {
    try {
      return (await this.cache.get<T>(key)) ?? undefined;
    } catch (error) {
      this.logger.warn({ msg: "Cache read failed, treating as miss", key, error });
      return undefined;
    }
  }

  private async writeCache(key: string, value: unknown, ttlMs: number): Promise<void> {
    try {
      await this.cache.set(key, value, ttlMs);
    } catch (error) {
      this.logger.warn({ msg: "Cache write failed", key, error });
    }
  }
}
