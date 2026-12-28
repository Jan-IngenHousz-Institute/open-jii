import { faker } from "@faker-js/faker";
/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-non-null-assertion, @typescript-eslint/no-unsafe-return */
import { StatusCodes } from "http-status-codes";

import { contract } from "@repo/api/contract";
import type {
  AddExperimentLocationsBody,
  UpdateExperimentLocationsBody,
} from "@repo/api/domains/experiment/experiment.schema";
import type {
  ExperimentLocationList,
  ExperimentPlaceSearchResponse,
  ExperimentGeocodeResponse,
} from "@repo/api/domains/experiment/locations/experiment-locations.schema";
import type { ErrorResponse } from "@repo/api/shared/errors";

import { AuthorizationService } from "../../authorization/authorization.service";
import { success, failure, AppError, assertSuccess } from "../../common/utils/fp-utils";
import type { SuperTestResponse } from "../../test/test-harness";
import { TestHarness } from "../../test/test-harness";
import { GeocodeLocationUseCase } from "../application/use-cases/experiment-locations/geocode-location";
import { SearchPlacesUseCase } from "../application/use-cases/experiment-locations/search-places";
import { UpdateExperimentUseCase } from "../application/use-cases/update-experiment/update-experiment";
import type { CreateLocationDto } from "../core/models/experiment-locations.model";
import { LocationRepository } from "../core/repositories/experiment-location.repository";

describe("ExperimentLocationsController", () => {
  const testApp = TestHarness.App;
  let testUserId: string;

  beforeAll(async () => {
    await testApp.setup();
  });

  beforeEach(async () => {
    await testApp.beforeEach();
    testUserId = await testApp.createTestUser({});
  });

  afterEach(() => {
    testApp.afterEach();
  });

  afterAll(async () => {
    await testApp.teardown();
  });

  describe("getExperimentLocations", () => {
    it("should return all locations of an experiment", async () => {
      // Create an experiment
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Locations List",
        userId: testUserId,
      });

      // Add locations to the experiment
      const locationRepository = testApp.module.get(LocationRepository);
      const locationsToAdd: CreateLocationDto[] = [
        {
          experimentId: experiment.id,
          name: "Berlin Office",
          latitude: 52.52,
          longitude: 13.405,
          country: "Germany",
          region: "Berlin",
          municipality: "Berlin",
          postalCode: "10117",
          addressLabel: "Brandenburg Gate, Pariser Platz, Berlin, Germany",
        },
        {
          experimentId: experiment.id,
          name: "London Office",
          latitude: 51.5074,
          longitude: -0.1278,
          country: "United Kingdom",
          region: "England",
          municipality: "London",
          postalCode: "SW1A 1AA",
        },
      ];

      await locationRepository.createMany(locationsToAdd);

      // Get the list path
      const path = testApp.resolveOrpcPath(contract.experiments.getExperimentLocations, {
        id: experiment.id,
      });

      // Request the locations list
      const response: SuperTestResponse<ExperimentLocationList> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      // Assert the response
      expect(response.body).toHaveLength(2);

      // Check that both locations are present with correct structure
      const berlinLocation = response.body.find((loc: any) => loc.name === "Berlin Office");
      const londonLocation = response.body.find((loc: any) => loc.name === "London Office");

      expect(berlinLocation).toBeDefined();
      expect(berlinLocation).toMatchObject({
        name: "Berlin Office",
        latitude: 52.52,
        longitude: 13.405,
        country: "Germany",
        region: "Berlin",
        municipality: "Berlin",
        postalCode: "10117",
        addressLabel: "Brandenburg Gate, Pariser Platz, Berlin, Germany",
      });
      expect(berlinLocation!.id).toBeDefined();
      expect(berlinLocation!.createdAt).toBeDefined();
      expect(berlinLocation!.updatedAt).toBeDefined();

      expect(londonLocation).toBeDefined();
      expect(londonLocation).toMatchObject({
        name: "London Office",
        latitude: 51.5074,
        longitude: -0.1278,
        country: "United Kingdom",
        region: "England",
        municipality: "London",
        postalCode: "SW1A 1AA",
      });
      expect(londonLocation!.id).toBeDefined();
      expect(londonLocation!.createdAt).toBeDefined();
      expect(londonLocation!.updatedAt).toBeDefined();

      // Verify all locations have required fields
      response.body.forEach((location: any) => {
        expect(location.id).toBeDefined();
        expect(location.createdAt).toBeDefined();
        expect(location.updatedAt).toBeDefined();
      });
    });

    it("should return empty array when experiment has no locations", async () => {
      // Create an experiment
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment with No Locations",
        userId: testUserId,
      });

      // Get the list path
      const path = testApp.resolveOrpcPath(contract.experiments.getExperimentLocations, {
        id: experiment.id,
      });

      // Request the locations list
      const response: SuperTestResponse<ExperimentLocationList> = await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.OK);

      // Assert the response is empty array
      expect(response.body).toEqual([]);
    });

    it("should return 404 if experiment doesn't exist", async () => {
      const nonExistentId = faker.string.uuid();
      const path = testApp.resolveOrpcPath(contract.experiments.getExperimentLocations, {
        id: nonExistentId,
      });

      await testApp
        .get(path)
        .withAuth(testUserId)
        .expect(StatusCodes.NOT_FOUND)
        .expect(({ body }: { body: ErrorResponse }) => {
          expect(body.message).toContain("not found");
        });
    });

    it("should return 400 for invalid experiment UUID", async () => {
      const invalidId = "not-a-uuid";
      const path = testApp.resolveOrpcPath(contract.experiments.getExperimentLocations, {
        id: invalidId,
      });

      await testApp.get(path).withAuth(testUserId).expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 401 if not authenticated", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Locations List",
        userId: testUserId,
      });

      const path = testApp.resolveOrpcPath(contract.experiments.getExperimentLocations, {
        id: experiment.id,
      });

      await testApp.get(path).withoutAuth().expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("addExperimentLocations", () => {
    it("should add new locations to an experiment", async () => {
      // Create an experiment
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Adding Locations",
        userId: testUserId,
      });

      const locationsToAdd: AddExperimentLocationsBody = {
        locations: [
          {
            name: "Berlin Office",
            latitude: 52.52,
            longitude: 13.405,
          },
          {
            name: "Paris Office",
            latitude: 48.8566,
            longitude: 2.3522,
          },
        ],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.addExperimentLocations, {
        id: experiment.id,
      });

      const response: SuperTestResponse<ExperimentLocationList> = await testApp
        .post(path)
        .withAuth(testUserId)
        .send(locationsToAdd)
        .expect(StatusCodes.CREATED);

      // Assert the response
      expect(response.body).toHaveLength(2);

      // Check that both locations are present with correct structure
      const berlinLocation = response.body.find((loc: any) => loc.name === "Berlin Office");
      const parisLocation = response.body.find((loc: any) => loc.name === "Paris Office");

      expect(berlinLocation).toBeDefined();
      expect(berlinLocation).toMatchObject({
        name: "Berlin Office",
        latitude: 52.52,
        longitude: 13.405,
      });
      expect(berlinLocation!.id).toBeDefined();
      expect(berlinLocation!.createdAt).toBeDefined();
      expect(berlinLocation!.updatedAt).toBeDefined();

      expect(parisLocation).toBeDefined();
      expect(parisLocation).toMatchObject({
        name: "Paris Office",
        latitude: 48.8566,
        longitude: 2.3522,
      });
      expect(parisLocation!.id).toBeDefined();
      expect(parisLocation!.createdAt).toBeDefined();
      expect(parisLocation!.updatedAt).toBeDefined();

      // Verify all locations have required fields
      response.body.forEach((location) => {
        expect(location.id).toBeDefined();
        expect(location.createdAt).toBeDefined();
        expect(location.updatedAt).toBeDefined();
      });
    });

    it("should handle adding empty locations array", async () => {
      // Create an experiment
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Empty Locations",
        userId: testUserId,
      });

      const emptyLocations: AddExperimentLocationsBody = {
        locations: [],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.addExperimentLocations, {
        id: experiment.id,
      });

      const response: SuperTestResponse<ExperimentLocationList> = await testApp
        .post(path)
        .withAuth(testUserId)
        .send(emptyLocations)
        .expect(StatusCodes.CREATED);

      // Assert the response is empty array
      expect(response.body).toEqual([]);
    });

    it("should return 400 for invalid request body", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Invalid Request",
        userId: testUserId,
      });

      const invalidRequest = {
        locations: [
          {
            name: "Invalid Location",
            // Missing latitude and longitude
          },
        ],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.addExperimentLocations, {
        id: experiment.id,
      });

      await testApp
        .post(path)
        .withAuth(testUserId)
        .send(invalidRequest)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 404 if experiment doesn't exist", async () => {
      const nonExistentId = faker.string.uuid();
      const validRequest: AddExperimentLocationsBody = {
        locations: [
          {
            name: "Test Location",
            latitude: 52.52,
            longitude: 13.405,
          },
        ],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.addExperimentLocations, {
        id: nonExistentId,
      });

      await testApp
        .post(path)
        .withAuth(testUserId)
        .send(validRequest)
        .expect(StatusCodes.NOT_FOUND);
    });

    it("should return 401 if not authenticated", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Auth",
        userId: testUserId,
      });

      const validRequest: AddExperimentLocationsBody = {
        locations: [
          {
            name: "Test Location",
            latitude: 52.52,
            longitude: 13.405,
          },
        ],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.addExperimentLocations, {
        id: experiment.id,
      });

      await testApp.post(path).withoutAuth().send(validRequest).expect(StatusCodes.UNAUTHORIZED);
    });
  });

  it("refuses a mixed PATCH before changing any experiment field", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Original", userId: testUserId });
    const id = experiment.id;
    const update = vi.spyOn(testApp.module.get(UpdateExperimentUseCase), "execute");
    const path = testApp.resolveOrpcPath(contract.experiments.updateExperiment, { id });
    const response = await testApp
      .patch(path)
      .withAuth(testUserId)
      .send({ name: "Changed", locations: [{ name: "Trial", latitude: 10, longitude: 10 }] })
      .expect(StatusCodes.BAD_REQUEST);
    expect(JSON.stringify(response.body)).toContain("PUT /api/v1/experiments/{id}/locations");
    expect(update).not.toHaveBeenCalled();
    const saved = await testApp.get(path).withAuth(testUserId).expect(StatusCodes.OK);
    expect(saved.body).toMatchObject({ name: "Original" });
  });

  it("rolls back both changes when the managed replacement fails after inserting valid locations", async () => {
    const { experiment } = await testApp.createExperiment({ name: "Trial", userId: testUserId });
    const id = experiment.id;
    const repository = testApp.module.get(LocationRepository);
    const original = await repository.createMany([
      { experimentId: id, name: "Old", latitude: 10, longitude: 10 },
    ]);
    assertSuccess(original);
    let insertedCount = 0;
    const create = vi
      .spyOn(repository, "createMany")
      .mockImplementationOnce(async (locations, tx) => {
        create.mockRestore();
        const inserted = await repository.createMany(locations, tx);
        assertSuccess(inserted);
        insertedCount = inserted.value.length;
        return failure(AppError.internal("Simulated failure after insert"));
      });
    const path = testApp.resolveOrpcPath(contract.experiments.updateExperimentLocations, { id });
    await testApp
      .put(path)
      .withAuth(testUserId)
      .send({ locations: [{ name: "New", latitude: 11, longitude: 12 }] })
      .expect(StatusCodes.INTERNAL_SERVER_ERROR);
    expect(insertedCount).toBe(1);
    const stored = await repository.findByExperimentId(id);
    assertSuccess(stored);
    expect(stored.value).toEqual(original.value);
  });

  describe("updateExperimentLocations", () => {
    it("should replace all locations for an experiment", async () => {
      // Create an experiment
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Updating Locations",
        userId: testUserId,
      });

      // Add initial locations
      const locationRepository = testApp.module.get(LocationRepository);
      const initialLocations: CreateLocationDto[] = [
        {
          experimentId: experiment.id,
          name: "Initial Location",
          latitude: 10.0,
          longitude: 10.0,
        },
      ];

      await locationRepository.createMany(initialLocations);

      // Update with new locations
      const newLocations: UpdateExperimentLocationsBody = {
        locations: [
          {
            name: "New Location 1",
            latitude: 30.0,
            longitude: 30.0,
          },
          {
            name: "New Location 2",
            latitude: 40.0,
            longitude: 40.0,
          },
        ],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.updateExperimentLocations, {
        id: experiment.id,
      });

      const response: SuperTestResponse<ExperimentLocationList> = await testApp
        .put(path)
        .withAuth(testUserId)
        .send(newLocations)
        .expect(StatusCodes.OK);

      // Assert the response
      expect(response.body).toHaveLength(2);

      // Check that both locations are present with correct structure
      const location1 = response.body.find((loc: any) => loc.name === "New Location 1");
      const location2 = response.body.find((loc: any) => loc.name === "New Location 2");

      expect(location1).toBeDefined();
      expect(location1).toMatchObject({
        name: "New Location 1",
        latitude: 30,
        longitude: 30,
      });
      expect(location1!.id).toBeDefined();
      expect(location1!.createdAt).toBeDefined();
      expect(location1!.updatedAt).toBeDefined();

      expect(location2).toBeDefined();
      expect(location2).toMatchObject({
        name: "New Location 2",
        latitude: 40,
        longitude: 40,
      });
      expect(location2!.id).toBeDefined();
      expect(location2!.createdAt).toBeDefined();
      expect(location2!.updatedAt).toBeDefined();

      // Verify old location is gone
      const locationNames = response.body.map((l: any) => l.name);
      expect(locationNames).not.toContain("Initial Location");
    });

    it("should handle updating to empty locations (remove all)", async () => {
      // Create an experiment
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Removing All Locations",
        userId: testUserId,
      });

      // Add initial locations
      const locationRepository = testApp.module.get(LocationRepository);
      const initialLocations: CreateLocationDto[] = [
        {
          experimentId: experiment.id,
          name: "Location to Remove",
          latitude: 10.0,
          longitude: 10.0,
        },
      ];

      await locationRepository.createMany(initialLocations);

      // Update with empty array
      const emptyLocations: UpdateExperimentLocationsBody = {
        locations: [],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.updateExperimentLocations, {
        id: experiment.id,
      });

      const response: SuperTestResponse<ExperimentLocationList> = await testApp
        .put(path)
        .withAuth(testUserId)
        .send(emptyLocations)
        .expect(StatusCodes.OK);

      // Assert the response is empty array
      expect(response.body).toEqual([]);
    });

    it("should return 400 for invalid request body", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Invalid Update",
        userId: testUserId,
      });

      const invalidRequest = {
        locations: [
          {
            name: "Invalid Location",
            latitude: "not-a-number",
            longitude: 13.405,
          },
        ],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.updateExperimentLocations, {
        id: experiment.id,
      });

      await testApp
        .put(path)
        .withAuth(testUserId)
        .send(invalidRequest)
        .expect(StatusCodes.BAD_REQUEST);
    });

    it("should return 404 if experiment doesn't exist", async () => {
      const nonExistentId = faker.string.uuid();
      const validRequest: UpdateExperimentLocationsBody = {
        locations: [
          {
            name: "Test Location",
            latitude: 52.52,
            longitude: 13.405,
          },
        ],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.updateExperimentLocations, {
        id: nonExistentId,
      });

      await testApp.put(path).withAuth(testUserId).send(validRequest).expect(StatusCodes.NOT_FOUND);
    });

    it("should return 401 if not authenticated", async () => {
      const { experiment } = await testApp.createExperiment({
        name: "Test Experiment for Auth",
        userId: testUserId,
      });

      const validRequest: UpdateExperimentLocationsBody = {
        locations: [
          {
            name: "Test Location",
            latitude: 52.52,
            longitude: 13.405,
          },
        ],
      };

      const path = testApp.resolveOrpcPath(contract.experiments.updateExperimentLocations, {
        id: experiment.id,
      });

      await testApp.put(path).withoutAuth().send(validRequest).expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("searchPlaces", () => {
    it("should search for places and return results", async () => {
      const mockSearchResults = [
        {
          label: "New York City, NY, USA",
          latitude: 40.7128,
          longitude: -74.006,
          country: "USA",
          region: "NY",
          municipality: "New York City",
          postalCode: "10001",
        },
        {
          label: "London, UK",
          latitude: 51.5074,
          longitude: -0.1276,
          country: "GBR",
          region: "England",
          municipality: "London",
          postalCode: "E1 6AN",
        },
      ];

      // Mock the search places use case
      const searchPlacesUseCase = testApp.module.get(SearchPlacesUseCase);
      vi.spyOn(searchPlacesUseCase, "execute").mockResolvedValue(success(mockSearchResults));

      const path = "/api/v1/locations/search";

      const response: SuperTestResponse<ExperimentPlaceSearchResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .query({ query: "New York", maxResults: 10 })
        .expect(StatusCodes.OK);

      expect(response.body).toEqual(mockSearchResults);

      expect(response.body).toEqual(mockSearchResults);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(searchPlacesUseCase.execute).toHaveBeenCalledWith({
        query: "New York",
        maxResults: 10,
      });
    });

    it("should return empty array when no places found", async () => {
      const searchPlacesUseCase = testApp.module.get(SearchPlacesUseCase);
      vi.spyOn(searchPlacesUseCase, "execute").mockResolvedValue(success([]));

      const path = "/api/v1/locations/search";

      const response: SuperTestResponse<ExperimentPlaceSearchResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .query({ query: "NonexistentPlace" })
        .expect(StatusCodes.OK);

      expect(response.body).toEqual([]);
    });

    it("should return error when search fails", async () => {
      const searchPlacesUseCase = testApp.module.get(SearchPlacesUseCase);
      vi.spyOn(searchPlacesUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Search failed")),
      );

      const path = "/api/v1/locations/search";

      const response: SuperTestResponse<ErrorResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .query({ query: "test" })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);

      expect(response.body.message).toBe("Search failed");
    });

    it("should require authentication", async () => {
      const path = "/api/v1/locations/search";

      await testApp
        .get(path)
        .withoutAuth()
        .query({ query: "test" })
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("geocodeLocation", () => {
    it("should geocode coordinates and return place information", async () => {
      const mockGeocodeResults = [
        {
          label: "123 Main St, New York, NY 10001, USA",
          latitude: 40.7128,
          longitude: -74.006,
          country: "USA",
          region: "NY",
          municipality: "New York",
          postalCode: "10001",
        },
      ];

      // Mock the geocode location use case
      const geocodeLocationUseCase = testApp.module.get(GeocodeLocationUseCase);
      vi.spyOn(geocodeLocationUseCase, "execute").mockResolvedValue(success(mockGeocodeResults));

      const path = "/api/v1/locations/geocode";

      const response: SuperTestResponse<ExperimentGeocodeResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .query({ latitude: 40.7128, longitude: -74.006 })
        .expect(StatusCodes.OK);

      expect(response.body).toEqual(mockGeocodeResults);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(geocodeLocationUseCase.execute).toHaveBeenCalledWith({
        latitude: 40.7128,
        longitude: -74.006,
      });
    });

    it("should return empty array when no places found for coordinates", async () => {
      const geocodeLocationUseCase = testApp.module.get(GeocodeLocationUseCase);
      vi.spyOn(geocodeLocationUseCase, "execute").mockResolvedValue(success([]));

      const path = "/api/v1/locations/geocode";

      const response: SuperTestResponse<ExperimentGeocodeResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .query({ latitude: 0, longitude: 0 })
        .expect(StatusCodes.OK);

      expect(response.body).toEqual([]);
    });

    it("should return error when geocoding fails", async () => {
      const geocodeLocationUseCase = testApp.module.get(GeocodeLocationUseCase);
      vi.spyOn(geocodeLocationUseCase, "execute").mockResolvedValue(
        failure(AppError.internal("Geocoding failed")),
      );

      const path = "/api/v1/locations/geocode";

      const response: SuperTestResponse<ErrorResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .query({ latitude: 40.7128, longitude: -74.006 })
        .expect(StatusCodes.INTERNAL_SERVER_ERROR);

      expect(response.body.message).toBe("Geocoding failed");
    });

    it("should handle edge case coordinates", async () => {
      const mockGeocodeResults = [
        {
          label: "Antarctica",
          latitude: -90,
          longitude: 0,
          country: "Antarctica",
        },
      ];

      const geocodeLocationUseCase = testApp.module.get(GeocodeLocationUseCase);
      vi.spyOn(geocodeLocationUseCase, "execute").mockResolvedValue(success(mockGeocodeResults));

      const path = "/api/v1/locations/geocode";

      const response: SuperTestResponse<ExperimentGeocodeResponse> = await testApp
        .get(path)
        .withAuth(testUserId)
        .query({ latitude: -90, longitude: 0 })
        .expect(StatusCodes.OK);

      expect(response.body).toEqual(mockGeocodeResults);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(geocodeLocationUseCase.execute).toHaveBeenCalledWith({
        latitude: -90,
        longitude: 0,
      });
    });

    it("should require authentication", async () => {
      const path = "/api/v1/locations/geocode";

      await testApp
        .get(path)
        .withoutAuth()
        .query({ latitude: "40.7128", longitude: "-74.006" })
        .expect(StatusCodes.UNAUTHORIZED);
    });
  });

  describe("authorization", () => {
    it.each([
      {
        name: "get locations",
        action: "read",
        request: (experimentId: string, userId: string) =>
          testApp
            .get(
              testApp.resolveOrpcPath(contract.experiments.getExperimentLocations, {
                id: experimentId,
              }),
            )
            .withAuth(userId),
      },
      {
        name: "add locations",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .post(
              testApp.resolveOrpcPath(contract.experiments.addExperimentLocations, {
                id: experimentId,
              }),
            )
            .withAuth(userId)
            .send({ locations: [] }),
      },
      {
        name: "update locations",
        action: "manage",
        request: (experimentId: string, userId: string) =>
          testApp
            .put(
              testApp.resolveOrpcPath(contract.experiments.updateExperimentLocations, {
                id: experimentId,
              }),
            )
            .withAuth(userId)
            .send({ locations: [] }),
      },
    ])("requires $action access to $name", async ({ action, request }) => {
      const { experiment } = await testApp.createExperiment({
        name: "Guarded private experiment",
        userId: testUserId,
        visibility: "private",
      });
      const unrelatedUserId = await testApp.createTestUser({});
      const canSpy = vi.spyOn(testApp.module.get(AuthorizationService), "can");

      await request(experiment.id, unrelatedUserId).expect(StatusCodes.FORBIDDEN);

      expect(canSpy).toHaveBeenCalledTimes(1);
      expect(canSpy).toHaveBeenCalledWith(unrelatedUserId, {
        resourceType: "experiment",
        resourceId: experiment.id,
        action,
      });
    });
  });
});
