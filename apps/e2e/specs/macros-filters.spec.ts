import { testSharedFilters, testSearchAndClear } from "../list-filters.ts";

const filters = { language: "r", visibility: "public" };

testSharedFilters({
  view: "macro",
  filters,
  chips: ["Language is R", "Visibility is Public"],
  shown: "[Seed] ANOVA Analysis",
  hidden: "[Seed] Phi2 Quantum Yield",
});

testSearchAndClear({
  view: "macro",
  filters,
  term: "ANOVA",
  matchingName: "[Seed] ANOVA Analysis",
  excludedName: "[Seed] Statistical Summary",
});
