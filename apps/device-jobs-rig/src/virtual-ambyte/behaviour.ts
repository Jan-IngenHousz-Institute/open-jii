/** How a virtual Ambyte departs from a unit where everything works. */
export const BEHAVIOURS = [
  "healthy",
  "rolls-back",
  "busy",
  "never-connects",
  "no-jobs-policy",
  "protects-before-install",
  "protects-during-install",
  "refuses-signature",
] as const;

export type Behaviour = (typeof BEHAVIOURS)[number];
