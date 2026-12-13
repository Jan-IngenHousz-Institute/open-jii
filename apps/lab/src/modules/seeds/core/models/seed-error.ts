// Only explicitly safe domain messages may cross the seed RPC boundary. Driver
// errors can carry SQL parameters (including confidential genotype/lot details).
export class SeedError extends Error {}
export function seedFailure(error: unknown): never {
  if (error instanceof SeedError) throw error;
  throw new SeedError("Seed operation failed. Please retry.");
}
