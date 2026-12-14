const permissions = [
  ["openjii:read", "read"],
  ["openjii:write", "write"],
  ["profile", "profile"],
  ["offline_access", "offlineAccess"],
  ["openid", "signIn"],
] as const;

export function oauthPermissions(grantedScopes: string, addedScopes = "") {
  const scopes = grantedScopes.split(" ");
  const added = addedScopes.split(" ");
  return permissions.flatMap(([scope, key]) =>
    scopes.includes(scope) ? [{ key, added: added.includes(scope) }] : [],
  );
}
