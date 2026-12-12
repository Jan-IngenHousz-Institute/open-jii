import { testSharedFilters, testSearchAndClear } from "../list-filters.ts";

const filters = { visibility: "public" };

testSharedFilters({
  view: "workbook",
  filters,
  chips: ["Visibility is Public"],
  shown: "[Seed] Wheat Phenotyping Workbook",
});

testSearchAndClear({
  view: "workbook",
  filters,
  term: "Wheat",
  matchingName: "[Seed] Wheat Phenotyping Workbook",
  excludedName: "[Seed] Corn Measurement Workbook",
});
