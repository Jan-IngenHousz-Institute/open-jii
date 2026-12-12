import { testSharedFilters, testSearchAndClear } from "../list-filters.ts";

const filters = { family: "ambyte", visibility: "public" };

testSharedFilters({
  view: "protocol",
  filters,
  chips: ["Family is Ambyte", "Visibility is Public"],
  shown: "[Seed] Soil Moisture Probe",
  hidden: "[Seed] Chlorophyll Fluorescence v1",
});

testSearchAndClear({
  view: "protocol",
  filters,
  term: "Light & Temperature",
  matchingName: "[Seed] Ambient Light & Temperature",
  excludedName: "[Seed] Soil Moisture Probe",
});
