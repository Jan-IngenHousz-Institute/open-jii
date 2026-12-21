import nock from "nock";

import { TestHarness } from "../../../../../test/test-harness";
import { assertFailure, assertSuccess } from "../../../../utils/fp-utils";
import { DatabricksAuthService } from "../auth/auth.service";
import { DatabricksJobsService } from "./jobs.service";

// Constants for testing
const MOCK_ACCESS_TOKEN = "mock-token";
const MOCK_EXPIRES_IN = 3600;

describe("DatabricksJobsService", () => {
  const testApp = TestHarness.App;
  const databricksHost = `${process.env.DATABRICKS_HOST}`;

  let jobsService: DatabricksJobsService;
  let authService: DatabricksAuthService;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    jobsService = testApp.module.get(DatabricksJobsService);
    jobsService.clearJobIdCache();

    authService = testApp.module.get(DatabricksAuthService);
    authService.clearTokenCache();

    nock.cleanAll();
  });

  afterEach(() => {
    testApp.afterEach();
    nock.cleanAll();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("healthCheck", () => {
    it("should return successful health check when Databricks API is available", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock jobs list API call
      nock(databricksHost)
        .get(DatabricksJobsService.JOBS_ENDPOINT + "/list")
        .query(true)
        .reply(200, {
          jobs: [{ job_id: 12345, settings: { name: "Test Job" } }],
        });

      // Execute health check
      const result = await jobsService.healthCheck();

      // Assert result is success
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toEqual({
        healthy: true,
        service: "databricks",
      });
    });

    it("should return unhealthy status when Databricks API returns error", async () => {
      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock jobs list API call with error
      nock(databricksHost)
        .get(DatabricksJobsService.JOBS_ENDPOINT + "/list")
        .query(true)
        .reply(500, { error: "Internal Server Error" });

      // Execute health check
      const result = await jobsService.healthCheck();

      // Assert result is failure
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toContain("Databricks service unavailable");
    });

    it("should handle token fetch failure during health check", async () => {
      // Mock token request with error
      nock(databricksHost)
        .post(DatabricksAuthService.TOKEN_ENDPOINT)
        .reply(401, { error_description: "Invalid client credentials" });

      // Execute health check
      const result = await jobsService.healthCheck();

      // Assert result is failure
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toContain("Databricks service unavailable");
    });
  });

  describe("getJobIdByName", () => {
    const clientId = `${process.env.DATABRICKS_CLIENT_ID}`;

    const mockToken = () =>
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

    const mockList = (name: string, pageToken?: string) =>
      nock(databricksHost)
        .get(DatabricksJobsService.JOBS_ENDPOINT + "/list")
        .query({
          name,
          limit: "25",
          expand_tasks: "false",
          ...(pageToken ? { page_token: pageToken } : {}),
        });

    const mockJob = (jobId: number, runAs: string) =>
      nock(databricksHost)
        .get(DatabricksJobsService.JOBS_ENDPOINT + "/get")
        .query({ job_id: String(jobId) })
        .reply(200, { job_id: jobId, run_as_user_name: runAs });

    const listed = (...jobIds: number[]) => ({
      jobs: jobIds.map((jobId) => ({ job_id: jobId, settings: { name: "listed" } })),
    });

    it("returns the id of the one job with that name, and caches it", async () => {
      mockToken();
      mockList("Lookup-Unique").reply(200, listed(111));
      mockJob(111, clientId);

      const first = await jobsService.getJobIdByName("Lookup-Unique");
      const second = await jobsService.getJobIdByName("Lookup-Unique");

      assertSuccess(first);
      assertSuccess(second);
      expect(first.value).toBe(111);
      expect(second.value).toBe(111);
      expect(nock.isDone()).toBe(true);
    });

    it("fails as not found when the response has no jobs", async () => {
      mockToken();
      mockList("Lookup-Missing").reply(200, {});

      const result = await jobsService.getJobIdByName("Lookup-Missing");

      assertFailure(result);
      expect(result.error.statusCode).toBe(404);
      expect(result.error.message).toContain("No Databricks job named Lookup-Missing");
    });

    it("skips a job with the same name that runs as someone else", async () => {
      mockToken();
      mockList("Lookup-Planted").reply(200, listed(1, 2));
      mockJob(1, "someone@example.com");
      mockJob(2, clientId);

      const result = await jobsService.getJobIdByName("Lookup-Planted");

      assertSuccess(result);
      expect(result.value).toBe(2);
    });

    it("fails as not found when the only job with the name runs as someone else", async () => {
      mockToken();
      mockList("Lookup-Planted-Alone").reply(200, listed(1));
      mockJob(1, "someone@example.com");

      const result = await jobsService.getJobIdByName("Lookup-Planted-Alone");

      assertFailure(result);
      expect(result.error.statusCode).toBe(404);
    });

    it("fails when two jobs with the name run as the backend's principal", async () => {
      mockToken();
      mockList("Lookup-Duplicate").reply(200, listed(1, 2));
      mockJob(1, clientId);
      mockJob(2, clientId);

      const result = await jobsService.getJobIdByName("Lookup-Duplicate");

      assertFailure(result);
      expect(result.error.message).toContain("More than one Databricks job named Lookup-Duplicate");
    });

    it("finds the backend's job on a later page", async () => {
      mockToken();
      mockList("Lookup-Paged").reply(200, { ...listed(1), next_page_token: "page-2" });
      mockList("Lookup-Paged", "page-2").reply(200, listed(2));
      mockJob(1, "someone@example.com");
      mockJob(2, clientId);

      const result = await jobsService.getJobIdByName("Lookup-Paged");

      assertSuccess(result);
      expect(result.value).toBe(2);
    });

    it("fails when a second job of the backend's principal is on a later page", async () => {
      mockToken();
      mockList("Lookup-Paged-Duplicate").reply(200, { ...listed(1), next_page_token: "page-2" });
      mockList("Lookup-Paged-Duplicate", "page-2").reply(200, listed(2));
      mockJob(1, clientId);
      mockJob(2, clientId);

      const result = await jobsService.getJobIdByName("Lookup-Paged-Duplicate");

      assertFailure(result);
      expect(result.error.message).toContain(
        "More than one Databricks job named Lookup-Paged-Duplicate",
      );
    });

    it("does not cache a failed lookup", async () => {
      mockToken();
      mockList("Lookup-Retry").reply(503, { message: "Service unavailable" });
      mockList("Lookup-Retry").reply(200, listed(222));
      mockJob(222, clientId);

      const failed = await jobsService.getJobIdByName("Lookup-Retry");
      const retried = await jobsService.getJobIdByName("Lookup-Retry");

      assertFailure(failed);
      assertSuccess(retried);
      expect(retried.value).toBe(222);
    });
  });

  describe("triggerJob", () => {
    it("should successfully trigger a job", async () => {
      const jobId = 12345;
      const experimentId = "exp-123";
      const mockParams = {
        EXPERIMENT_ID: "exp-123",
        EXPERIMENT_SCHEMA: "Test Experiment",
        USER_ID: "user-456",
      };

      const mockResponse = {
        run_id: 12345,
        number_in_job: 1,
      };

      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock job run-now request
      nock(databricksHost)
        .post(DatabricksJobsService.JOBS_ENDPOINT + "/run-now")
        .reply(200, mockResponse);

      // Execute trigger job
      const result = await jobsService.triggerJob(jobId, mockParams, experimentId);

      // Assert result is success
      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value).toEqual(mockResponse);
    });

    it("should handle API errors when triggering a job", async () => {
      const jobId = 12345;
      const experimentId = "exp-123";
      const mockParams = {
        EXPERIMENT_ID: "exp-123",
        EXPERIMENT_SCHEMA: "Test Experiment",
        USER_ID: "user-456",
      };

      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock job run-now request with error
      nock(databricksHost)
        .post(DatabricksJobsService.JOBS_ENDPOINT + "/run-now")
        .reply(400, { message: "Invalid job parameters" });

      // Execute trigger job
      const result = await jobsService.triggerJob(jobId, mockParams, experimentId);

      // Assert result is failure
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toContain("Databricks job trigger");
    });

    it("should handle token fetch failure when triggering a job", async () => {
      const jobId = 12345;
      const experimentId = "exp-123";
      const mockParams = {
        EXPERIMENT_ID: "exp-123",
        EXPERIMENT_SCHEMA: "Test Experiment",
        USER_ID: "user-456",
      };

      // Mock token request with error
      nock(databricksHost)
        .post(DatabricksAuthService.TOKEN_ENDPOINT)
        .reply(401, { error_description: "Invalid client credentials" });

      // Execute trigger job
      const result = await jobsService.triggerJob(jobId, mockParams, experimentId);

      // Assert result is failure
      expect(result.isSuccess()).toBe(false);
      assertFailure(result);
      expect(result.error.message).toContain("Databricks job trigger");
    });
  });

  describe("triggerJob - validateJobRunResponse", () => {
    it("should fail when Databricks returns response without run_id", async () => {
      const jobId = 12345;
      const mockParams = {
        EXPERIMENT_ID: "exp-123",
        USER_ID: "user-456",
      };

      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock job run-now returning response without run_id
      nock(databricksHost)
        .post(DatabricksJobsService.JOBS_ENDPOINT + "/run-now")
        .reply(200, { number_in_job: 1 });

      const result = await jobsService.triggerJob(jobId, mockParams);

      expect(result.isFailure()).toBe(true);
      assertFailure(result);
      expect(result.error.message).toContain("Databricks job trigger");
    });
  });

  describe("getJobRunStatus", () => {
    it("should successfully get job run status", async () => {
      const runId = 12345;

      const mockResponse = {
        run_id: runId,
        state: { life_cycle_state: "RUNNING", state_message: "" },
        start_time: Date.now(),
      };

      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock runs/get API call
      nock(databricksHost)
        .get(DatabricksJobsService.JOBS_ENDPOINT + "/runs/get")
        .query({ run_id: runId })
        .reply(200, mockResponse);

      const result = await jobsService.getJobRunStatus(runId);

      expect(result.isSuccess()).toBe(true);
      assertSuccess(result);
      expect(result.value.run_id).toBe(runId);
      expect(result.value.state.life_cycle_state).toBe("RUNNING");
    });

    it("should handle API errors when getting job run status", async () => {
      const runId = 12345;

      // Mock token request
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      // Mock runs/get API call with error
      nock(databricksHost)
        .get(DatabricksJobsService.JOBS_ENDPOINT + "/runs/get")
        .query({ run_id: runId })
        .reply(404, { message: "Run not found" });

      const result = await jobsService.getJobRunStatus(runId);

      expect(result.isFailure()).toBe(true);
      assertFailure(result);
      expect(result.error.message).toContain("Failed to get job run status");
    });

    it("should handle token fetch failure when getting job run status", async () => {
      const runId = 12345;

      // Mock token request with error
      nock(databricksHost)
        .post(DatabricksAuthService.TOKEN_ENDPOINT)
        .reply(401, { error_description: "Invalid client credentials" });

      const result = await jobsService.getJobRunStatus(runId);

      expect(result.isFailure()).toBe(true);
      assertFailure(result);
      expect(result.error.message).toContain("Failed to get job run status");
    });
  });

  describe("getJobRunOutput", () => {
    it("returns a task run's error and trace", async () => {
      const taskRunId = 907183647783172;

      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      nock(databricksHost)
        .get(DatabricksJobsService.JOBS_ENDPOINT + "/runs/get-output")
        .query({ run_id: taskRunId })
        .reply(200, {
          error: "ExportError: EXPORT_ERROR[no_data] nothing to export",
          error_trace: "Traceback (most recent call last): ...",
        });

      const result = await jobsService.getJobRunOutput(taskRunId);

      assertSuccess(result);
      expect(result.value.error).toBe("ExportError: EXPORT_ERROR[no_data] nothing to export");
      expect(result.value.error_trace).toContain("Traceback");
    });

    it("should handle API errors when getting a job run's output", async () => {
      nock(databricksHost).post(DatabricksAuthService.TOKEN_ENDPOINT).reply(200, {
        access_token: MOCK_ACCESS_TOKEN,
        expires_in: MOCK_EXPIRES_IN,
        token_type: "Bearer",
      });

      nock(databricksHost)
        .get(DatabricksJobsService.JOBS_ENDPOINT + "/runs/get-output")
        .query({ run_id: 1 })
        .reply(400, { message: "Retrieving the output of a job run is not supported" });

      const result = await jobsService.getJobRunOutput(1);

      assertFailure(result);
      expect(result.error.message).toContain("Failed to get job run output");
    });
  });
});
