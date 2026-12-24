import type { ClickHouseClient } from "@clickhouse/client";
import { faker } from "@faker-js/faker";
import { Logger } from "@nestjs/common";
import type { INestApplication, ModuleMetadata, Type } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { TestingModule } from "@nestjs/testing";
import { Test } from "@nestjs/testing";
import type { AnyProcedureContract } from "@orpc/contract";
import { getOpenAPIMeta } from "@orpc/openapi";
import { config } from "dotenv";
import { Logger as PinoNestLogger, PARAMS_PROVIDER_TOKEN } from "nestjs-pino";
import nock from "nock";
import { resolve } from "path";
import type request from "supertest";
import type { Response } from "supertest";
import type { App } from "supertest/types";

import type { SharingResourceType } from "@repo/api/domains/sharing/sharing.schema";
import { auth } from "@repo/auth/server";
import type { DatabaseInstance } from "@repo/database";
import {
  benchInstrumentDeclarationRevisions,
  benchInstrumentDeclarations,
  calibrationDefinitionVersions,
  calibrationDefinitions,
  calibrationRuns,
  experimentMembers,
  experimentLocations,
  experiments,
  invitations,
  deviceGroups,
  iotDevices,
  users,
  sessions,
  auditLogs,
  profiles,
  protocols,
  organizations,
  oauthClients,
  organizationMembers,
  organizationInvitations,
  organizationJoinRequests,
  teams,
  teamMembers,
  flows,
  macros,
  workbooks,
  workbookVersions,
  accounts,
  experimentDashboards,
  experimentVisualizations,
  experimentDataOutbox,
  experimentExports,
  experimentUploads,
  experimentJoinCodes,
  experimentJoinRequests,
  resourceGrants,
  resourceVisits,
  apiKeys,
  ensurePersonalOrganization,
  eq,
  newsletterOperations,
  verifications,
} from "@repo/database";

import { AppModule } from "../app.module";
import { backendPinoHttpOptions } from "../common/config/backend-logger";
import { configureJsonBodyParser } from "../common/config/body-parser";
import { SingleReplyExpressAdapter } from "../common/http/single-reply-express.adapter";
import { AnalyticsAdapter } from "../common/modules/analytics/analytics.adapter";
import { ExperimentDataOutboxWorker } from "../experiments/application/services/experiment-data-outbox.worker";
import { ExportRunReconcilerService } from "../experiments/application/services/export-run-reconciler.service";
import { UploadRunReconcilerService } from "../experiments/application/services/upload-run-reconciler.service";
import { NewsletterQueueWorker } from "../newsletter/application/services/newsletter-queue.worker";
import { NotificationOutboxWorker } from "../notifications/application/services/notification-outbox.worker";
import type { CreateWorkbookVersionDto } from "../workbooks/core/models/workbook-version.model";
import { requestsTo } from "./local-requests";
import { MockAnalyticsAdapter } from "./mocks/adapters/analytics.adapter.mock";
import { QuietExperimentDataOutboxWorker } from "./quiet-experiment-data-outbox.worker";
import { QuietExportRunReconcilerService } from "./quiet-export-run-reconciler";
import { QuietNewsletterQueueWorker } from "./quiet-newsletter-queue.worker";
import { QuietNotificationOutboxWorker } from "./quiet-notification-outbox.worker";
import { QuietUploadRunReconcilerService } from "./quiet-upload-run-reconciler";
import { emptyStore, testStoreAdmin } from "./store-admin";

// Ensure test environment is loaded
config({ path: resolve(import.meta.dirname, "../../.env.test") });

interface AdapterDefinition {
  real: Type;
  mock: Type;
}

const ADAPTERS = {
  AnalyticsAdapter: {
    real: AnalyticsAdapter,
    mock: MockAnalyticsAdapter,
  },
} satisfies Record<string, AdapterDefinition>;

type AdapterKey = keyof typeof ADAPTERS;

export interface TestSetupOptions {
  mock?: Partial<Record<AdapterKey, boolean>>;
  useProductionBodyParser?: boolean;
  controllers?: ModuleMetadata["controllers"];
  /**
   * Writes the app's log lines here as the deployed backend's pino would, at every level, instead
   * of dropping them.
   */
  logTo?: { write(line: string): void };
}

/**
 * nestjs-pino builds one pino-http per process on first use, and backend specs share a process, so
 * a sink only takes effect after this test-only reset, which its package entry does not export.
 */
async function resetPinoRoot(): Promise<void> {
  const entry = import.meta.resolve("nestjs-pino");
  const pinoLogger = (await import(new URL("./PinoLogger.js", entry).href)) as {
    __resetOutOfContextForTests(): void;
  };
  pinoLogger.__resetOutOfContextForTests();
}

export type SuperTestResponse<T> = Omit<Response, "body"> & { body: T };
export { MockAnalyticsAdapter } from "./mocks/adapters/analytics.adapter.mock";

export class TestHarness {
  private app: INestApplication<App> | null = null;
  private static _appInstance: TestHarness | null = null;
  private readonly _imports: ModuleMetadata["imports"];
  private _module: TestingModule | null = null;
  private _request: ReturnType<typeof request> | null = null;
  private _store: ClickHouseClient | null = null;
  private storeUsed = false;
  private loggedToSink = false;

  private constructor(imports: ModuleMetadata["imports"]) {
    this._imports = imports;
  }

  public static get App() {
    return this._appInstance ?? (this._appInstance = new this([AppModule]));
  }

  /**
   * Set up the application for testing
   */
  public async setup(options: TestSetupOptions = {}) {
    const mockFlags = options.mock ?? {};

    if (!this.app) {
      // Configure nock to prevent any real HTTP requests during tests
      nock.disableNetConnect();
      // But allow this machine, by either name: the test app, the test store and local fakes
      nock.enableNetConnect(/^(localhost|127\.0\.0\.1):\d+$/);

      const moduleBuilder = Test.createTestingModule({
        imports: this._imports,
        controllers: options.controllers,
      });

      // The outbox loop is silenced for every spec: its schedule and its nudge would
      // otherwise drain rows the spec under test had only queued. `drain()` stays real.
      moduleBuilder
        .overrideProvider(NotificationOutboxWorker)
        .useClass(QuietNotificationOutboxWorker)
        .overrideProvider(ExperimentDataOutboxWorker)
        .useClass(QuietExperimentDataOutboxWorker);
      moduleBuilder
        .overrideProvider(ExportRunReconcilerService)
        .useClass(QuietExportRunReconcilerService);
      moduleBuilder
        .overrideProvider(UploadRunReconcilerService)
        .useClass(QuietUploadRunReconcilerService);
      moduleBuilder.overrideProvider(NewsletterQueueWorker).useClass(QuietNewsletterQueueWorker);

      for (const [name, { real, mock }] of Object.entries(ADAPTERS) as [
        AdapterKey,
        AdapterDefinition,
      ][]) {
        const useMock = mockFlags[name] === true;

        moduleBuilder.overrideProvider(real).useClass(useMock ? mock : real);
      }

      if (options.logTo) {
        await resetPinoRoot();
        this.loggedToSink = true;
        moduleBuilder.overrideProvider(PARAMS_PROVIDER_TOKEN).useValue({
          pinoHttp: [
            { ...backendPinoHttpOptions, transport: undefined, level: "trace" },
            options.logTo,
          ],
        });
      }

      this._module = await moduleBuilder.compile();

      const app = this._module.createNestApplication<NestExpressApplication>(
        new SingleReplyExpressAdapter(),
        { logger: false, ...(options.useProductionBodyParser ? { bodyParser: false } : {}) },
      );
      if (options.useProductionBodyParser) configureJsonBodyParser(app);
      if (options.logTo) app.useLogger(app.get(PinoNestLogger));
      this.app = app;

      this._request = await requestsTo(this.app);
    }
  }

  /**
   * Clean up database before each test
   */
  public async beforeEach() {
    try {
      if (!this._module) {
        await this.setup();
      }

      await this.clearDatabase();
      await this.clearStore();
      this.resetMockAdapters();
    } catch (e) {
      // Fail loudly: a swallowed cleanup error leaves the shared test DB
      // polluted, which surfaces later as confusing duplicate-key failures.
      console.error("Failed to clean up database for integration tests.", e);
      throw e;
    }
  }

  /**
   * Close the application after tests
   */
  public async teardown() {
    try {
      await this.clearDatabase();
      await this.clearStore();
    } finally {
      const app = this.app;
      this.app = null;
      try {
        await app?.close();
      } finally {
        if (this.loggedToSink) {
          // Nest's global logger still points at the pino root reset below; the other apps run silent.
          Logger.overrideLogger(false);
          await resetPinoRoot();
          this.loggedToSink = false;
        }

        nock.cleanAll();
        nock.enableNetConnect();
      }
    }
  }

  /**
   * Global teardown that closes database connections - only call this once at the very end
   */
  public async globalTeardown() {
    await this.teardown();

    // Close database connections
    await this.database.$client.end();
  }

  /**
   * Clean up after each test
   */
  public afterEach() {
    // Reset auth to unauthenticated state
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
  }

  /**
   * Access to the database instance
   */
  public get database(): DatabaseInstance {
    if (!this._module) {
      throw new Error("Call setup() before accessing the database.");
    }

    // Get the database instance from the module
    return this._module.get<DatabaseInstance>("DATABASE");
  }

  /**
   * The test store the app reads as its reader, here as its admin, for specs to insert the rows the
   * feed would.
   */
  public get store(): ClickHouseClient {
    this.storeUsed = true;
    this._store ??= testStoreAdmin();
    return this._store;
  }

  /** Empties the store's tables once a spec has written to it, keeping the migration ledger. */
  private async clearStore(): Promise<void> {
    if (!this._store || !this.storeUsed) {
      return;
    }

    await emptyStore(this._store);
    this.storeUsed = false;
  }

  private async clearDatabase(): Promise<void> {
    // Ensure the module is set up before attempting to clear the database
    if (!this._module) {
      return;
    }

    // Clean up test data in correct order (respecting foreign key constraints)
    // resource_grants is polymorphic (no FK to org/resource), so it is not
    // cleared by cascade — delete it explicitly to keep tests isolated.
    await this.database.delete(resourceGrants).execute();
    await this.database.delete(resourceVisits).execute();
    await this.database.delete(auditLogs).execute();
    await this.database.delete(invitations).execute();
    await this.database.delete(experimentJoinRequests).execute();
    // Cascades with experiments, but the `code` unique index spans every row, so a
    // leftover would collide with a later test rather than merely linger.
    await this.database.delete(experimentJoinCodes).execute();
    // No foreign key, so nothing cascades to it.
    await this.database.delete(experimentDataOutbox).execute();
    await this.database.delete(experimentExports).execute();
    await this.database.delete(experimentUploads).execute();
    await this.database.delete(experimentMembers).execute();
    await this.database.delete(experimentLocations).execute();
    // Dashboards/visualizations reference experiments, delete before experiments
    await this.database.delete(experimentVisualizations).execute();
    await this.database.delete(experimentDashboards).execute();
    await this.database.delete(workbookVersions).execute();
    await this.database.delete(workbooks).execute();
    // Flows reference experiments, so delete flows before experiments
    await this.database.delete(flows).execute();
    await this.database.delete(experiments).execute();
    await this.database.delete(protocols).execute();
    // Macros reference users, so delete macros before users
    await this.database.delete(macros).execute();
    await this.database.delete(profiles).execute();
    // Every org-owned resource reaches organizations through a RESTRICT FK — nothing an
    // organization owns is destroyed with it — so all of them go first. Workbooks and
    // experiments are already gone above; devices, device groups, and calibration
    // definitions are not. Runs RESTRICT on definitions, applied rows cascade off runs.
    await this.database.delete(calibrationRuns).execute();
    await this.database.delete(calibrationDefinitions).execute();
    await this.database.delete(benchInstrumentDeclarationRevisions).execute();
    await this.database.delete(benchInstrumentDeclarations).execute();
    await this.database.delete(iotDevices).execute();
    await this.database.delete(deviceGroups).execute();
    await this.database.delete(organizations).execute();
    // Sessions/accounts reference users, delete before users
    await this.database.delete(sessions).execute();
    await this.database.delete(accounts).execute();
    // Verifications key off an email rather than a user id, so nothing cascades
    // them; a real sign-in writes them and they would otherwise accumulate.
    await this.database.delete(verifications).execute();
    // Kept when their account goes, so nothing cascades them either.
    await this.database.delete(newsletterOperations).execute();
    // Test clients can register without an owner, so deleting users leaves them behind.
    await this.database.delete(oauthClients).execute();
    await this.database.delete(users).execute();
  }

  private resetMockAdapters() {
    if (!this._module) {
      return;
    }

    for (const { real, mock } of Object.values(ADAPTERS) as AdapterDefinition[]) {
      const providerInstance = this._module.get<unknown>(real, { strict: false });
      const MockClass = mock as new (...args: unknown[]) => unknown;

      if (
        providerInstance instanceof MockClass &&
        typeof (providerInstance as { reset?: () => void }).reset === "function"
      ) {
        (providerInstance as { reset: () => void }).reset();
      }
    }
  }

  /**
   * Create helper functions for making HTTP requests with authentication support
   */
  private request = (method: "get" | "post" | "put" | "patch" | "delete") => (url: string) => {
    if (!this._request) {
      throw new Error("Call setup() before making requests.");
    }

    const req = this._request[method](url);

    // Return a function that accepts an optional userId and mock session
    const extendedReq = Object.assign(req, {
      // Used for adding auth headers
      withAuth: (userId: string, email?: string) => {
        // Add mock session to request
        req.set("Authorization", `Bearer test-token-for-${userId}`);
        // Mock the Better Auth session
        this.mockUserSession(userId, {}, email);
        return req;
      },
      // Signs the user in through one of their API keys, as Better Auth's key plugin does: the
      // session's id is the key's and its token the key the request sends.
      withApiKey: (userId: string, key: { id: string; key: string }) => {
        req.set("x-api-key", key.key);
        this.mockUserSession(userId, { id: key.id, token: key.key });
        return req;
      },
      withoutAuth: () => {
        // Ensure no auth headers
        req.unset("Authorization");
        // Mock no session
        this.mockNoSession();
        return req;
      },
      // Used for typing response body type
      withResponseType: <T, _>() => {
        return req as request.Test & { body: T };
      },
    });

    return extendedReq;
  };

  // Mock the Better Auth session for testing
  private mockUserSession(
    userId: string,
    {
      id = `session-${userId}`,
      token = `test-token-${userId}`,
    }: { id?: string; token?: string } = {},
    email = "test@example.com",
  ) {
    vi.mocked(auth.api.getSession).mockResolvedValue({
      session: {
        id,
        userId,
        token,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
        ipAddress: "127.0.0.1",
        userAgent: "test-agent",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      user: {
        id: userId,
        name: "Test User",
        email,
        emailVerified: false,
        image: null,
        registered: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
  }

  // Mock no session for unauthorized tests
  private mockNoSession() {
    vi.mocked(auth.api.getSession).mockResolvedValue(null);
  }

  /**
   * The session lookup the app calls. Specs share one app, which keeps the mock from the file that
   * started it, so a spec's own import of `auth` can be another mock.
   */
  public get sessionLookup() {
    return vi.mocked(auth.api.getSession);
  }

  // HTTP request methods
  public get: ReturnType<typeof this.request> = this.request("get");
  public post: ReturnType<typeof this.request> = this.request("post");
  public put: ReturnType<typeof this.request> = this.request("put");
  public patch: ReturnType<typeof this.request> = this.request("patch");
  public delete: ReturnType<typeof this.request> = this.request("delete");

  public get module() {
    if (!this._module) {
      throw new Error("Call setup() before accessing the module.");
    }
    return this._module;
  }

  public get application() {
    if (!this.app) {
      throw new Error("Call setup() before accessing the application.");
    }
    return this.app;
  }

  public async createTestUser({
    email = faker.internet.email(),
    name = faker.person.fullName(),
    emailVerified = false,
    image = null,
    activated = true,
    createProfile = true,
    registered = true,
    deletedAt = null,
  }: {
    email?: string;
    name?: string;
    emailVerified?: boolean;
    image?: string | null;
    activated?: boolean;
    createProfile?: boolean;
    registered?: boolean;
    deletedAt?: Date | null;
  } = {}): Promise<string> {
    const [user] = await this.database
      .insert(users)
      .values({ email, name, emailVerified, image, registered })
      .returning();

    if (createProfile) {
      // Split name into firstName and lastName for profile
      let firstName = "Test";
      let lastName = "User";
      if (name) {
        const parts = name.split(" ");
        firstName = parts[0];
        lastName = parts.slice(1).join(" ") || "User";
      }

      await this.database.insert(profiles).values({
        userId: user.id,
        firstName,
        lastName,
        activated,
        deletedAt,
      });
    }

    return user.id;
  }

  /**
   * Helper to create an experiment for testing
   */
  public async createExperiment(data: {
    name: string;
    userId: string;
    description?: string;
    status?: "active" | "stale" | "archived" | "published";
    visibility?: "private" | "public";
    embargoUntil?: Date;
    anonymizeContributors?: boolean;
    organizationId?: string;
  }) {
    const organizationId =
      data.organizationId ?? (await ensurePersonalOrganization(this.database, { id: data.userId }));
    const [experiment] = await this.database
      .insert(experiments)
      .values({
        name: data.name,
        description: data.description ?? "Test description",
        status: data.status ?? "active",
        visibility: data.visibility ?? "private",
        embargoUntil: data.embargoUntil ?? new Date(Date.now() + 90 * 24 * 60 * 60 * 1000),
        ...(data.anonymizeContributors === undefined
          ? {}
          : { anonymizeContributors: data.anonymizeContributors }),
        createdBy: data.userId,
        organizationId,
      })
      .returning();

    // No creator grant: full control follows from owning the experiment (the
    // creator owns the personal org above), and seeding one here would build a
    // state the create path cannot produce.
    return { experiment };
  }

  /**
   * Give a user the read-and-contribute tier on an experiment: what being added as
   * a collaborator means. Mirrors what the runtime paths write.
   */
  public addExperimentCollaborator(experimentId: string, userId: string) {
    return this.addResourceGrant({
      resourceType: "experiment",
      resourceId: experimentId,
      granteeType: "user",
      granteeId: userId,
      role: "viewer",
    });
  }

  /**
   * Give a user a direct `admin` grant on an experiment — someone the resource was
   * deliberately shared with at the full-control tier, not its creator (creators
   * hold no grant; their control comes from the owning org).
   */
  public addExperimentAdmin(experimentId: string, userId: string) {
    return this.addResourceAdmin("experiment", experimentId, userId);
  }

  /**
   * Seed a direct `admin` grant, authored by the grantee. This is a *shared-with*
   * admin: the `create*` helpers deliberately do not call it, because a creator
   * grant is a state no create path produces.
   */
  public addResourceAdmin(resourceType: SharingResourceType, resourceId: string, userId: string) {
    return this.addResourceGrant({
      resourceType,
      resourceId,
      granteeType: "user",
      granteeId: userId,
      role: "admin",
      createdBy: userId,
    });
  }

  /**
   * Create a standalone (non-personal) organization for testing. Returns its id.
   */
  public async createOrganization(
    name = `Org ${faker.string.uuid()}`,
    options: {
      slug?: string;
      visibility?: "private" | "public";
      description?: string | null;
      location?: string | null;
      type?:
        | "research_institute"
        | "non_profit"
        | "private_company"
        | "government_agency"
        | "university";
    } = {},
  ): Promise<string> {
    const [org] = await this.database
      .insert(organizations)
      .values({
        name,
        slug: options.slug ?? `org-${faker.string.uuid()}`,
        ...(options.visibility ? { visibility: options.visibility } : {}),
        ...(options.description === undefined ? {} : { description: options.description }),
        ...(options.location === undefined ? {} : { location: options.location }),
        ...(options.type ? { type: options.type } : {}),
      })
      .returning();
    return org.id;
  }

  /** Create a team inside an organization. Returns its id. */
  public async createTeam(organizationId: string, name = `Team ${faker.string.uuid()}`) {
    const [team] = await this.database.insert(teams).values({ organizationId, name }).returning();
    return team.id;
  }

  public async addTeamMember(teamId: string, userId: string) {
    const [member] = await this.database.insert(teamMembers).values({ teamId, userId }).returning();
    return member;
  }

  /** Seed a pending organization join request straight into the table. */
  public async addOrganizationJoinRequest(
    organizationId: string,
    userId: string,
    options: { message?: string; status?: "pending" | "approved" | "rejected" | "cancelled" } = {},
  ) {
    const [row] = await this.database
      .insert(organizationJoinRequests)
      .values({
        organizationId,
        userId,
        message: options.message ?? null,
        ...(options.status ? { status: options.status } : {}),
      })
      .returning();
    return row;
  }

  /** Seed a Better Auth organization invitation. Defaults to pending, 48h out. */
  public async addOrganizationInvitation(data: {
    organizationId: string;
    email: string;
    inviterId: string;
    role?: string | null;
    teamId?: string | null;
    status?: string;
    expiresAt?: Date;
  }) {
    const [invitation] = await this.database
      .insert(organizationInvitations)
      .values({
        organizationId: data.organizationId,
        email: data.email.toLowerCase(),
        inviterId: data.inviterId,
        role: data.role === undefined ? "member" : data.role,
        teamId: data.teamId ?? null,
        ...(data.status ? { status: data.status } : {}),
        expiresAt: data.expiresAt ?? new Date(Date.now() + 48 * 60 * 60 * 1000),
      })
      .returning();
    return invitation;
  }

  /** The user's personal organization id, provisioning it if needed. */
  public personalOrganizationId(userId: string): Promise<string> {
    return ensurePersonalOrganization(this.database, { id: userId });
  }

  public async addOrganizationMember(
    organizationId: string,
    userId: string,
    role: "owner" | "admin" | "member" = "member",
  ) {
    const [membership] = await this.database
      .insert(organizationMembers)
      .values({ organizationId, userId, role })
      .returning();

    return membership;
  }

  /** Seed one of the user's API keys, with its row as Better Auth's key plugin keeps it. */
  public async createApiKey(
    userId: string,
    data: { enabled?: boolean; expiresAt?: Date | null } = {},
  ) {
    const key = `jii_${faker.string.alphanumeric(64)}`;
    const [row] = await this.database
      .insert(apiKeys)
      .values({ name: "Script", key, referenceId: userId, ...data })
      .returning();
    return row;
  }

  /** Seed a resource grant. */
  public async addResourceGrant(data: {
    resourceType: SharingResourceType;
    resourceId: string;
    granteeType: "user" | "team" | "organization";
    granteeId: string;
    role: "owner" | "admin" | "viewer";
    createdBy?: string;
  }) {
    const [grant] = await this.database.insert(resourceGrants).values(data).returning();
    return grant;
  }

  /** Seed a visit, by default to an experiment and now. */
  public async addResourceVisit(data: {
    userId: string;
    resourceId: string;
    resourceType?: "experiment" | "protocol" | "macro" | "workbook";
    visitedAt?: Date;
  }) {
    const [visit] = await this.database
      .insert(resourceVisits)
      .values({ resourceType: "experiment", ...data })
      .returning();
    return visit;
  }

  /** Remove a seeded resource grant by id (e.g. to reproduce a revocation). */
  public async removeResourceGrant(grantId: string) {
    await this.database.delete(resourceGrants).where(eq(resourceGrants.id, grantId));
  }

  /**
   * Helper to attach a location to an experiment for testing
   */
  public async addExperimentLocation(data: {
    experimentId: string;
    name: string;
    country?: string;
    region?: string;
    municipality?: string;
    addressLabel?: string;
  }) {
    const [location] = await this.database
      .insert(experimentLocations)
      .values({
        experimentId: data.experimentId,
        name: data.name,
        latitude: "0",
        longitude: "0",
        country: data.country,
        region: data.region,
        municipality: data.municipality,
        addressLabel: data.addressLabel,
      })
      .returning();

    return location;
  }

  /**
   * Helper to create a protocol for testing
   */
  public async createProtocol(data: {
    name: string;
    description?: string;
    code?: Record<string, unknown>[];
    family?: "multispeq" | "ambyte" | "minipar" | "generic";
    createdBy: string;
    visibility?: "private" | "public";
    organizationId?: string;
  }) {
    const organizationId =
      data.organizationId ??
      (await ensurePersonalOrganization(this.database, { id: data.createdBy }));
    const [protocol] = await this.database
      .insert(protocols)
      .values({
        name: data.name,
        description: data.description ?? "Test protocol description",
        code: data.code ?? [{}],
        family: data.family ?? "multispeq",
        createdBy: data.createdBy,
        organizationId,
        ...(data.visibility ? { visibility: data.visibility } : {}),
      })
      .returning();
    return protocol;
  }

  /**
   * Helper to create an IoT device for testing
   */
  public async createIotDevice(data: {
    createdBy: string;
    serialNumber?: string;
    thingName?: string;
    /** Explicit `null` seeds a nameless device — the column is nullable in reality. */
    name?: string | null;
    deviceType?: "multispeq" | "ambyte" | "minipar" | "generic" | "ambit" | "mobile";
    status?: "registered" | "active" | "revoked" | "retired";
    certificateId?: string;
    certificateArn?: string;
    /** Explicit `null` seeds a device whose thing does not exist yet. */
    thingArn?: string | null;
    visibility?: "private" | "public";
    organizationId?: string;
    /** Marks the device as a bench reference set by this user. */
    benchReferenceBy?: string;
  }) {
    const serialNumber = data.serialNumber ?? faker.string.alphanumeric(12);
    const thingName = data.thingName ?? `test-device_${faker.string.uuid()}`;
    // Own the device with the creator's personal org (creator = owner member) so
    // the @CanAccess guard authorizes the creator, mirroring register-on-create.
    const organizationId =
      data.organizationId ??
      (await ensurePersonalOrganization(this.database, { id: data.createdBy }));
    const [device] = await this.database
      .insert(iotDevices)
      .values({
        thingName,
        thingArn:
          data.thingArn === undefined
            ? `arn:aws:iot:eu-central-1:000000000000:thing/${thingName}`
            : data.thingArn,
        serialNumber,
        name: data.name === undefined ? "Test device" : data.name,
        deviceType: data.deviceType ?? "generic",
        status: data.status ?? "registered",
        certificateId: data.certificateId ?? null,
        certificateArn: data.certificateArn ?? null,
        createdBy: data.createdBy,
        organizationId,
        ...(data.visibility ? { visibility: data.visibility } : {}),
        ...(data.benchReferenceBy
          ? { benchReferenceAt: new Date(), benchReferenceBy: data.benchReferenceBy }
          : {}),
      })
      .returning();
    return device;
  }

  /**
   * Helper to create a macro for testing
   */
  public async createMacro(data: {
    name: string;
    description?: string;
    language?: "python" | "r" | "javascript";
    code?: string;
    createdBy: string;
    visibility?: "private" | "public";
    organizationId?: string;
  }) {
    const macroId = crypto.randomUUID();
    const organizationId =
      data.organizationId ??
      (await ensurePersonalOrganization(this.database, { id: data.createdBy }));
    const [macro] = await this.database
      .insert(macros)
      .values({
        id: macroId,
        name: data.name,
        filename: `macro_${macroId.replace(/-/g, "").substring(0, 16)}`,
        description: data.description ?? "Test macro description",
        language: data.language ?? "python",
        code: data.code ?? btoa("print('hello')"),
        createdBy: data.createdBy,
        organizationId,
        ...(data.visibility ? { visibility: data.visibility } : {}),
      })
      .returning();
    return macro;
  }

  public async createCalibrationDefinition(data: {
    name: string;
    createdBy: string;
    family?: "minipar" | "ambit" | "multispeq" | "generic" | "ambyte";
    visibility?: "private" | "public";
    organizationId?: string;
  }) {
    const organizationId =
      data.organizationId ??
      (await ensurePersonalOrganization(this.database, { id: data.createdBy }));
    const [definition] = await this.database
      .insert(calibrationDefinitions)
      .values({
        name: data.name,
        family: data.family ?? "minipar",
        captureProcedure: {
          instruments: [{ role: "dut" }],
          steps: [
            {
              kind: "read",
              series: "reading",
              read: [{ instrument: "dut", command: "hello", as: "reply" }],
            },
          ],
        },
        script: "submit({})",
        outputSchema: { blocks: { par: { slope: { type: "number" } } } },
        createdBy: data.createdBy,
        organizationId,
        ...(data.visibility ? { visibility: data.visibility } : {}),
      })
      .returning();
    return definition;
  }

  public async createWorkbookVersion(data: CreateWorkbookVersionDto) {
    const [version] = await this.database.insert(workbookVersions).values(data).returning();
    return version;
  }

  /** Releases the definition's current version, as the release route does; returns the version row's id. */
  public async releaseCalibrationDefinition(definitionId: string, releasedBy: string) {
    const [definition] = await this.database
      .select()
      .from(calibrationDefinitions)
      .where(eq(calibrationDefinitions.id, definitionId));
    const [version] = await this.database
      .insert(calibrationDefinitionVersions)
      .values({
        definitionId,
        version: definition.version,
        captureProcedure: definition.captureProcedure,
        script: definition.script,
        outputSchema: definition.outputSchema,
        minFirmwareVersion: definition.minFirmwareVersion,
        maxFirmwareVersion: definition.maxFirmwareVersion,
        createdBy: releasedBy,
      })
      .returning();
    return version.id;
  }

  public async createWorkbook(data: {
    name: string;
    description?: string;
    cells?: unknown[];
    metadata?: Record<string, unknown>;
    createdBy: string;
    visibility?: "private" | "public";
    organizationId?: string;
  }) {
    const organizationId =
      data.organizationId ??
      (await ensurePersonalOrganization(this.database, { id: data.createdBy }));
    const [workbook] = await this.database
      .insert(workbooks)
      .values({
        name: data.name,
        description: data.description ?? "Test workbook description",
        cells: data.cells ?? [],
        metadata: data.metadata ?? {},
        createdBy: data.createdBy,
        organizationId,
        ...(data.visibility ? { visibility: data.visibility } : {}),
      })
      .returning();
    return workbook;
  }

  /**
   * Helper to resolve path parameters. Handles both `:key` (ts-rest) and
   * `{key}` (oRPC) placeholder styles.
   */
  public resolvePath(path: string, params: Record<string, string>): string {
    return Object.entries(params).reduce(
      (p, [key, value]) => p.replaceAll(`:${key}`, value).replaceAll(`{${key}}`, value),
      path,
    );
  }

  /**
   * Resolve an oRPC contract procedure's route into a request path.
   */
  public resolveOrpcPath(
    procedure: AnyProcedureContract,
    params: Record<string, string> = {},
  ): string {
    const path = getOpenAPIMeta(procedure)?.path;

    if (path === undefined) {
      throw new Error("oRPC procedure has no route path.");
    }

    return this.resolvePath(path, params);
  }

  /**
   * Build a minimal valid Flow graph for tests.
   * Defaults to a single question node (yes_no) and no edges.
   * Options allow changing question kind and adding an instruction node + edge.
   */
  public sampleFlowGraph(options?: {
    questionKind?: "yes_no" | "open_ended" | "multi_choice";
    includeInstruction?: boolean;
  }) {
    const kind = options?.questionKind ?? "yes_no";

    const questionContent =
      kind === "yes_no"
        ? { kind: "yes_no" as const, text: "Q1", required: false }
        : kind === "open_ended"
          ? { kind: "open_ended" as const, text: "Q1", required: false }
          : { kind: "multi_choice" as const, text: "Q1", options: ["a", "b"], required: false };

    const nodes: (
      | {
          id: string;
          type: "question";
          name: string;
          content: typeof questionContent;
          isStart: boolean;
        }
      | {
          id: string;
          type: "instruction";
          name: string;
          content: { text: string };
          isStart: boolean;
        }
    )[] = [
      {
        id: "n1",
        type: "question",
        name: "Q1",
        content: questionContent,
        isStart: true,
      },
    ];

    const edges: { id: string; source: string; target: string; label?: string | null }[] = [];

    if (options?.includeInstruction) {
      nodes.push({
        id: "n2",
        type: "instruction",
        name: "Read this",
        content: { text: "Note" },
        isStart: false,
      });
      edges.push({ id: "e1", source: "n1", target: "n2", label: "next" });
    }

    return { nodes, edges };
  }
}
