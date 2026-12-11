// Plain JavaScript: the backend loads this from node_modules, where Node does not strip types.
const permissions = [
  ["openjii:read", "read"],
  ["profile", "profile"],
  ["offline_access", "offlineAccess"],
  ["openid", "signIn"],
];

/**
 * @param {string} grantedScopes
 * @param {string} [addedScopes]
 */
export function oauthPermissions(grantedScopes, addedScopes = "") {
  const scopes = grantedScopes.split(" ");
  const added = addedScopes.split(" ");
  return permissions.flatMap(([scope, key]) =>
    scopes.includes(scope) ? [{ key, added: added.includes(scope) }] : [],
  );
}
