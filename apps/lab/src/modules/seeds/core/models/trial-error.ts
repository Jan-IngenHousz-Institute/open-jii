import { SeedError } from "./seed-error.ts";

export const trialNotFound = () => new SeedError("Seed record was not found");
