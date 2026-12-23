export interface InvalidationRequest {
  distributionId: string;
  /** Each starts with a slash. */
  paths: string[];
}
