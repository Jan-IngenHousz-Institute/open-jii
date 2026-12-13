import { SeedError } from "./seed-error";

export const trialNotFound = () => new SeedError("Seed record was not found");
