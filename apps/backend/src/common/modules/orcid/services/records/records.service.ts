import { HttpService } from "@nestjs/axios";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { isAxiosError } from "axios";
import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";

import { ErrorCodes } from "../../../../utils/error-codes";
import { AppError, Result, failure, success } from "../../../../utils/fp-utils";
import { retryAfterPauseMs } from "../../../../utils/retry-after";
import { zOrcidEmploymentsPayload, zOrcidPersonPayload } from "./records.types";
import type { OrcidRecordPayloads } from "./records.types";

export const ORCID_BASES = {
  production: { token: "https://orcid.org/oauth/token", api: "https://pub.orcid.org/v3.0" },
  sandbox: {
    token: "https://sandbox.orcid.org/oauth/token",
    api: "https://pub.sandbox.orcid.org/v3.0",
  },
};
const ORCID_ID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
const USER_AGENT = "openJII";
const REQUEST_TIMEOUT_MS = 5000;
/** How long reads go without a token after ORCID refused to issue or accept one. */
const TOKEN_RETRY_MS = 10 * 60 * 1000;
/** Axios's own time limit, and a connect that timed out. */
const TIMEOUT_CODES = new Set(["ECONNABORTED", "ETIMEDOUT"]);
// Node keeps connections alive and reuses them, so the retry brings agents that keep none.
const NEW_CONNECTION = {
  httpAgent: new HttpAgent({ keepAlive: false }),
  httpsAgent: new HttpsAgent({ keepAlive: false }),
};

type OrcidSection = "person" | "employments";

export interface OrcidClient {
  clientId: string;
  clientSecret: string;
}

function statusOf(error: unknown): number | undefined {
  return isAxiosError(error) ? error.response?.status : undefined;
}

/** A request not sent, because ORCID asked for a pause that has not ended. */
class OrcidPaused extends Error {
  override name = "OrcidPaused";
}

function isTimeout(error: unknown): boolean {
  return isAxiosError(error) && error.code !== undefined && TIMEOUT_CODES.has(error.code);
}

/**
 * A failure as it may be logged: ORCID's status and axios's error code. Never a message, which
 * a transport can fill with the request, the client secret in its body included.
 */
function describe(error: unknown): { orcidStatus?: number; error: string } {
  if (isAxiosError(error)) {
    return { orcidStatus: error.response?.status, error: error.code ?? "AxiosError" };
  }
  return { error: error instanceof Error ? error.name : "Unknown error" };
}

/**
 * Reads the person and employment sections of a public ORCID record. Nothing is cached: a
 * researcher who has just made their record public must see it on the next read.
 */
@Injectable()
export class OrcidRecordsService {
  private readonly logger = new Logger(OrcidRecordsService.name);
  /** Per request; a field so a spec can shorten it without fake timers. */
  requestTimeoutMs = REQUEST_TIMEOUT_MS;
  /** Read through this, so a spec can move the clock without fake timers. */
  now: () => number = () => Date.now();
  /** Until when no call goes to ORCID, after a 429. */
  pausedUntil = 0;
  /** Until when reads go without a token, after ORCID refused to issue or accept one. */
  tokenRefusedUntil = 0;
  /** The client a read-public token is asked for with; null reads anonymously. */
  client: OrcidClient | null;
  bases: { token: string; api: string };

  private token: string | null = null;
  private tokenRequest: Promise<string | null> | null = null;

  constructor(
    private readonly httpService: HttpService,
    configService: ConfigService,
  ) {
    const clientId = configService.get<string>("orcid.clientId")?.trim();
    const clientSecret = configService.get<string>("orcid.clientSecret")?.trim();
    this.client = clientId && clientSecret ? { clientId, clientSecret } : null;
    this.bases =
      configService.get<string>("orcid.environment") === "sandbox"
        ? ORCID_BASES.sandbox
        : ORCID_BASES.production;
  }

  /** Drops the kept token, as a change of client in a spec needs. */
  forgetToken(): void {
    this.token = null;
    this.tokenRequest = null;
    this.tokenRefusedUntil = 0;
  }

  async read(orcidId: string): Promise<Result<OrcidRecordPayloads>> {
    if (!ORCID_ID.test(orcidId)) {
      this.logger.warn({ msg: "Refused to read a malformed ORCID iD", operation: "readOrcid" });
      return failure(this.unavailable());
    }
    if (this.now() < this.pausedUntil) {
      return failure(this.unavailable());
    }

    const [person, employments] = await Promise.allSettled([
      this.get<unknown>(orcidId, "person"),
      this.get<unknown>(orcidId, "employments"),
    ]);
    if (person.status === "fulfilled" && employments.status === "fulfilled") {
      const personPayload = zOrcidPersonPayload.safeParse(person.value);
      const employmentsPayload = zOrcidEmploymentsPayload.safeParse(employments.value);
      if (personPayload.success && employmentsPayload.success) {
        return success({ person: personPayload.data, employments: employmentsPayload.data });
      }
      this.logger.error({
        msg: "ORCID answered a record section in an unexpected shape",
        operation: "readOrcid",
        section: personPayload.success ? "employments" : "person",
      });
      return failure(this.unavailable());
    }

    const errors = [person, employments].flatMap((outcome) =>
      outcome.status === "rejected" ? [outcome.reason as unknown] : [],
    );
    // A 429 has already paused every call to ORCID, as it arrived.
    if (errors.some((error) => statusOf(error) === 429 || error instanceof OrcidPaused)) {
      return failure(this.unavailable());
    }
    this.logger.error({
      msg: "ORCID record read failed",
      operation: "readOrcid",
      ...describe(errors[0]),
    });
    return failure(this.unavailable());
  }

  /**
   * One section's read. A refused token is dropped and the read runs again with a new one; when
   * that is refused too, or no new one is issued, it runs once more without a token. Apart from
   * that, one request that times out is sent once more, with the same token or none.
   */
  private async get<T>(orcidId: string, section: OrcidSection): Promise<T> {
    let retryLeft = true;
    const request = async (token: string | null): Promise<T> => {
      try {
        return await this.request<T>(`${orcidId}/${section}`, token);
      } catch (error) {
        if (!retryLeft || !isTimeout(error)) throw error;
        retryLeft = false;
        this.logger.warn({
          msg: "ORCID read timed out, trying once more",
          operation: "readOrcid",
          section,
          error: describe(error).error,
        });
        return this.request<T>(`${orcidId}/${section}`, token, NEW_CONNECTION);
      }
    };

    const token = await this.accessToken();
    try {
      return await request(token);
    } catch (error) {
      if (token === null || statusOf(error) !== 401) throw error;
      if (this.token === token) this.token = null;
    }
    const fresh = await this.accessToken();
    if (fresh === null) return request(null);
    try {
      return await request(fresh);
    } catch (error) {
      if (statusOf(error) !== 401) throw error;
      if (this.token === fresh) this.token = null;
      this.readWithoutToken("ORCID refused a new read-public token too", error);
      return request(null);
    }
  }

  /** Every read request, the retries included, goes through here, so none is sent in a pause. */
  private async request<T>(
    path: string,
    token: string | null,
    agents: Partial<typeof NEW_CONNECTION> = {},
  ): Promise<T> {
    this.throwIfPaused();
    try {
      const response = await this.httpService.axiosRef.get<T>(`${this.bases.api}/${path}`, {
        headers: {
          Accept: "application/json",
          "User-Agent": USER_AGENT,
          ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
        },
        timeout: this.requestTimeoutMs,
        ...agents,
      });
      return response.data;
    } catch (error) {
      this.pauseOn429(error);
      throw error;
    }
  }

  private throwIfPaused(): void {
    if (this.now() < this.pausedUntil) throw new OrcidPaused();
  }

  /**
   * ORCID answers each token request with a new token, so one is asked for and kept. Public
   * records read without one too, so a refused request means reading without a token for a
   * while; only a 429 fails the read.
   */
  private accessToken(): Promise<string | null> {
    if (!this.client || this.now() < this.tokenRefusedUntil) return Promise.resolve(null);
    if (this.token) return Promise.resolve(this.token);
    this.tokenRequest ??= this.requestToken(this.client)
      .catch((error: unknown) => {
        if (statusOf(error) === 429 || error instanceof OrcidPaused) throw error;
        this.readWithoutToken("ORCID did not issue a read-public token", error);
        return null;
      })
      .finally(() => {
        this.tokenRequest = null;
      });
    return this.tokenRequest;
  }

  /** Logged once per refusal: reads go without a token until the retry time. */
  private readWithoutToken(msg: string, error: unknown): void {
    if (this.now() < this.tokenRefusedUntil) return;
    this.tokenRefusedUntil = this.now() + TOKEN_RETRY_MS;
    this.logger.warn({
      msg: `${msg}, reading without a token`,
      operation: "orcidToken",
      retryInMs: TOKEN_RETRY_MS,
      ...describe(error),
    });
  }

  private async requestToken(client: OrcidClient): Promise<string> {
    this.throwIfPaused();
    const response = await this.httpService.axiosRef
      .post<{ access_token?: unknown }>(
        this.bases.token,
        new URLSearchParams({
          client_id: client.clientId,
          client_secret: client.clientSecret,
          grant_type: "client_credentials",
          scope: "/read-public",
        }).toString(),
        {
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": USER_AGENT,
          },
          // A redirect would carry the client secret in the body to wherever it points.
          maxRedirects: 0,
          timeout: this.requestTimeoutMs,
        },
      )
      .catch((error: unknown) => {
        this.pauseOn429(error);
        throw error;
      });
    const token = response.data.access_token;
    if (typeof token !== "string" || token === "") {
      throw new Error("ORCID answered a token request without a token");
    }
    this.token = token;
    return token;
  }

  /** Applied as each 429 arrives and logged once per 429; of several, the later end is kept. */
  private pauseOn429(error: unknown): void {
    if (statusOf(error) !== 429) return;
    const retryAfter: unknown = isAxiosError(error)
      ? error.response?.headers["retry-after"]
      : undefined;
    const pauseMs = retryAfterPauseMs(retryAfter, this.now());
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + pauseMs);
    this.logger.warn({
      msg: "ORCID is rate limiting us, pausing every call to it",
      operation: "pauseOrcid",
      pauseMs,
    });
  }

  private unavailable(): AppError {
    return AppError.unavailable("ORCID could not be reached", ErrorCodes.ORCID_UNAVAILABLE);
  }
}
