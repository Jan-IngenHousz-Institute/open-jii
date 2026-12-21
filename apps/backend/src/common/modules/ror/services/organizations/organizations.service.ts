import { HttpService } from "@nestjs/axios";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { isAxiosError } from "axios";
import type { AxiosError } from "axios";
import type { Cache } from "cache-manager";

import type { RorSearchItem } from "@repo/api/domains/organization/organization.schema";

import { getAxiosErrorMessage } from "../../../../utils/axios-error";
import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, Result, failure, success } from "../../../../utils/fp-utils";
import { retryAfterPauseMs } from "../../../../utils/retry-after";
import { ROR_CACHE } from "../../ror-cache";
import type { RorRecord, RorRecordPayload, RorSearchPayload } from "./organizations.types";
import { toRorOrganization } from "./to-ror-organization";

const ROR_API = "https://api.ror.org/v2/organizations";
const USER_AGENT = "openJII";
const REQUEST_TIMEOUT_MS = 5000;
const MAX_RESULTS = 10;

/**
 * ROR counts our whole backend as one caller, so answers are cached, a failed question is
 * not asked again for a while, and a 429 pauses every call to ROR.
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

/**
 * What a failed call to ROR is logged with. A search's text, and ROR's own error text that
 * can repeat it, stay out of every log line.
 */
function describe(error: unknown): { rorStatus?: number; error: string } {
  if (isAxiosError(error)) {
    return { rorStatus: error.response?.status, error: error.code ?? "AxiosError" };
  }
  return { error: error instanceof Error ? error.name : "Unknown error" };
}

/** A cache key's kind, without the search text or identifier after it. */
function keyKind(key: string): string {
  return key.slice(0, key.indexOf(":") + 1);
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
  /** Read through this, so a spec can move the clock without fake timers. */
  now: () => number = () => Date.now();
  /**
   * Until when no call goes to ROR, after a 429. A field rather than a cache entry, so the
   * cache dropping entries cannot end the pause early.
   */
  pausedUntil = 0;

  constructor(
    private readonly httpService: HttpService,
    @Inject(ROR_CACHE)
    private readonly cache: Cache,
  ) {}

  async search(text: string): Promise<Result<RorSearchItem[]>> {
    // Lower-cased so a capital AND, OR or NOT in a name is a word, not an operator.
    const query = text.trim().toLowerCase();

    const cached = await this.readCache<RorSearchItem[]>(`${SEARCH_PREFIX}${query}`);
    if (cached) {
      return success(cached);
    }
    if (await this.readCache<true>(`${SEARCH_FAILED_PREFIX}${query}`)) {
      return failure(this.unavailable());
    }
    if (this.isPaused()) {
      return failure(this.unavailable());
    }

    let items: RorRecordPayload[] = [];
    let refusal: { rorStatus?: number; error: string } | undefined;
    try {
      const response = await this.httpService.axiosRef.get<RorSearchPayload>(ROR_API, {
        params: { query: rorSearchQuery(query) },
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        timeout: this.requestTimeoutMs,
      });
      // ROR answers a query it cannot parse with 200 and `errors` in place of `items`.
      if (response.data.errors && !response.data.items) {
        refusal = { rorStatus: response.status, error: "ErrorsInAnswer" };
      } else {
        // Only what ROR marks active: a missing status is not taken as active.
        items = (response.data.items ?? [])
          .filter((item) => item.status === "active")
          .slice(0, MAX_RESULTS);
      }
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 429) {
        return failure(this.pause(error));
      }
      if (!(isAxiosError(error) && error.response?.status === 400)) {
        this.logger.error({ msg: "ROR search failed", operation: "searchRor", ...describe(error) });
        await this.writeCache(`${SEARCH_FAILED_PREFIX}${query}`, true, FAILURE_TTL_MS);
        return failure(this.unavailable());
      }
      refusal = describe(error);
    }

    if (refusal !== undefined) {
      this.logger.warn({
        msg: "ROR refused a search, answering it as no results",
        operation: "searchRor",
        ...refusal,
      });
      await this.writeCache(`${SEARCH_PREFIX}${query}`, [], SEARCH_TTL_MS);
      return success([]);
    }

    const records: RorRecord[] = items.map((item) => ({
      organization: toRorOrganization(item),
      status: "active",
    }));
    // The dialog's record read and the link that follows it, without asking ROR again.
    for (const record of records) {
      await this.writeCache(
        `${RECORD_PREFIX}${record.organization.rorId}`,
        { record },
        RECORD_TTL_MS,
      );
    }
    const organizations: RorSearchItem[] = records.map(({ organization }) => ({
      rorId: organization.rorId,
      name: organization.name,
      location: organization.location,
    }));
    await this.writeCache(`${SEARCH_PREFIX}${query}`, organizations, SEARCH_TTL_MS);
    return success(organizations);
  }

  /** `fresh` asks ROR even with a copy cached, still within the pause and a failure's back-off. */
  async getRecord(rorId: string, { fresh = false } = {}): Promise<Result<RorRecord>> {
    const cached = fresh
      ? undefined
      : await this.readCache<CachedRecord>(`${RECORD_PREFIX}${rorId}`);
    if (cached) {
      return this.found(cached.record, rorId);
    }
    if (await this.readCache<true>(`${RECORD_FAILED_PREFIX}${rorId}`)) {
      return failure(this.unavailable());
    }
    if (this.isPaused()) {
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
      if (isAxiosError(error) && error.response?.status === 429) {
        return failure(this.pause(error));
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

  /** For a list shown from a search that a fresh read has proved stale. */
  async forgetSearches(): Promise<void> {
    // The store offers no listing or prefix delete, so all of ROR's entries go; it holds no others.
    try {
      await this.cache.clear();
    } catch (error) {
      this.logger.warn({ msg: "Cache clear failed", error: describe(error).error });
    }
  }

  private found(record: RorRecord | null, rorId: string): Result<RorRecord> {
    return record
      ? success(record)
      : failure(AppError.notFound(`ROR has no record ${rorId}`, ErrorCodes.ROR_RECORD_NOT_FOUND));
  }

  private isPaused(): boolean {
    return this.now() < this.pausedUntil;
  }

  /**
   * Logged once per 429, not again for the questions refused while paused. Requests in flight
   * together can answer different `Retry-After` values, so the later end is kept.
   */
  private pause(error: AxiosError): AppError {
    const pauseMs = retryAfterPauseMs(error.response?.headers["retry-after"], this.now());
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + pauseMs);
    this.logger.warn({
      msg: "ROR is rate limiting us, pausing every call to it",
      operation: "pauseRor",
      pauseMs,
    });
    return this.unavailable();
  }

  private unavailable(): AppError {
    return AppError.unavailable("ROR could not be reached", ErrorCodes.ROR_UNAVAILABLE);
  }

  /** A cache outage degrades to a miss rather than failing the request. */
  private async readCache<T>(key: string): Promise<T | undefined> {
    try {
      return (await this.cache.get<T>(key)) ?? undefined;
    } catch (error) {
      this.logger.warn({
        msg: "Cache read failed, treating as miss",
        key: keyKind(key),
        error: describe(error).error,
      });
      return undefined;
    }
  }

  private async writeCache(key: string, value: unknown, ttlMs: number): Promise<void> {
    try {
      await this.cache.set(key, value, ttlMs);
    } catch (error) {
      this.logger.warn({
        msg: "Cache write failed",
        key: keyKind(key),
        error: describe(error).error,
      });
    }
  }
}
