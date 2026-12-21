const permissions = [
  ["openjii:read", "read"],
  ["openjii:api:read", "apiRead"],
  ["openjii:write", "write"],
  ["openjii:api:write", "apiWrite"],
  ["profile", "profile"],
  ["offline_access", "offlineAccess"],
  ["openid", "signIn"],
] as const;

export function oauthPermissions(grantedScopes: string, addedScopes = "") {
  const scopes = grantedScopes.split(" ");
  const added = addedScopes.split(" ");
  return permissions.flatMap(([scope, key]) => {
    if (!scopes.includes(scope)) return [];
    if (key === "write" && scopes.includes("openjii:api:write")) return [];
    return [{ key, added: added.includes(scope) }];
  });
}
