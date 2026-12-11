export type OAuthPermissionKey = "read" | "profile" | "offlineAccess" | "signIn";

export declare function oauthPermissions(
  grantedScopes: string,
  addedScopes?: string,
): { key: OAuthPermissionKey; added: boolean }[];
