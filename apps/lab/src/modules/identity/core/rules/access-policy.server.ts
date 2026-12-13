import { configuredAuthProviders, githubIds } from "./auth-config.server.ts";
import { bootstrapRole } from "./auth-policy.ts";

interface Identity {
  retired?: boolean;
  providerId?: string;
  accountId?: string;
  email: string;
  emailVerified: boolean;
  orgIds?: string[];
  admittedOrgId?: string | null;
  // Live JII membership proved for this subject in the creating request.
  // Saved organization ids never stand in for it.
  jiiMember?: boolean;
}

// Called only for account creation or the explicit, one-time offline upgrade.
// Returning sign-ins and saved membership decisions never run this policy again.
export function initialAccess(environment: Record<string, string | undefined>, identity: Identity) {
  if (identity.retired) return { role: "user", accessStatus: "pending" };
  const providers = configuredAuthProviders(environment);
  const github = identity.providerId === "github" && providers.includes("github");
  const openjii = identity.providerId === "openjii" && providers.includes("openjii");
  const githubPreapproved =
    github &&
    identity.emailVerified &&
    githubIds(environment.AUTH_GITHUB_ALLOWED_IDS).has(identity.accountId ?? "");
  const listedAdmin = github
    ? githubPreapproved &&
      githubIds(environment.AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS).has(identity.accountId ?? "")
    : openjii &&
      bootstrapRole(
        identity.email,
        environment.BOOTSTRAP_ADMIN_EMAILS ?? "",
        identity.emailVerified,
      ) === "admin";
  const requiredOrg = environment.OPENJII_REQUIRED_ORG_ID;
  const orgPreapproved =
    openjii &&
    !!requiredOrg &&
    (identity.orgIds?.includes(requiredOrg) || identity.admittedOrgId === requiredOrg);
  return {
    role: listedAdmin && identity.jiiMember === true ? "admin" : "user",
    // Register admission keeps its own rules, independent of membership proof.
    accessStatus: githubPreapproved || orgPreapproved || listedAdmin ? "approved" : "pending",
  };
}
