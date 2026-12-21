import { oc } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { basicRead } from "../../../shared/basic-read.ts";
import { excludedFromBasicReads } from "../../../shared/disclosure.ts";
import {
  zAddExperimentLocationsBody,
  zExperimentGeocodeQuery,
  zExperimentGeocodeResponse,
  zExperimentIdPathParam,
  zExperimentLocationList,
  zExperimentPlaceSearchQuery,
  zExperimentPlaceSearchResponse,
  zUpdateExperimentLocationsBody,
} from "../experiment.schema.ts";

export const experimentLocationsContract = {
  getExperimentLocations: basicRead(
    "List the sampling locations recorded for an experiment, including coordinates and place names.",
  )
    .meta(
      openapi({ method: "GET", path: "/api/v1/experiments/{id}/locations", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam)
    .output(zExperimentLocationList),
  addExperimentLocations: oc
    .meta(
      openapi({ method: "POST", path: "/api/v1/experiments/{id}/locations", successStatus: 201 }),
    )
    .input(zExperimentIdPathParam.merge(zAddExperimentLocationsBody))
    .output(zExperimentLocationList),
  updateExperimentLocations: oc
    .meta(
      openapi({ method: "PUT", path: "/api/v1/experiments/{id}/locations", successStatus: 200 }),
    )
    .input(zExperimentIdPathParam.merge(zUpdateExperimentLocationsBody))
    .output(zExperimentLocationList),
  searchPlaces: excludedFromBasicReads("external-request")
    .meta(openapi({ method: "GET", path: "/api/v1/locations/search", successStatus: 200 }))
    .input(zExperimentPlaceSearchQuery)
    .output(zExperimentPlaceSearchResponse),
  geocodeLocation: excludedFromBasicReads("external-request")
    .meta(openapi({ method: "GET", path: "/api/v1/locations/geocode", successStatus: 200 }))
    .input(zExperimentGeocodeQuery)
    .output(zExperimentGeocodeResponse),
};
