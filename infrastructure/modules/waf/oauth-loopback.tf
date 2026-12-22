locals {
  # Only an explicit API domain on the corresponding ACL enables the desktop flow.
  oauth_web = var.service_name == "opennext"
  oauth_routes = local.oauth_web ? {
    GET  = "^(/(en-US|de-DE))?/(login|oauth/consent)\\z"
    POST = "^/(en-US|de-DE)/oauth/consent\\z"
  } : { GET = "/api/v1/auth/oauth2/authorize" }

  # Each condition matches the original query. The 200-character WAF limit requires
  # splitting the checks. The OAuth provider still verifies the client and signature.
  loopback_port = "(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])"
  # Apps choose their own callback path. The provider matches it to the app's metadata.
  oauth_callback = "redirect_uri=http%3A%2F%2F(?:127\\.0\\.0\\.1|localhost)%3A${local.loopback_port}(?:%2F[.a-zA-Z0-9_-]*)+"
  oauth_host     = "(?:[a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,}"
  oauth_segment  = "[.a-zA-Z0-9_-]+"
  # Desktop clients use an HTTPS metadata URL or a pre-registered UUID.
  oauth_registered_id = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
  oauth_client        = "client_id=(?:https%3A%2F%2F${local.oauth_host}(?:%2F${local.oauth_segment})+|${local.oauth_registered_id})"
  oauth_pkce          = "code_challenge=[a-zA-Z0-9_-]{43}&code_challenge_method=S256"
  oauth_scope         = "scope=[a-zA-Z0-9_-]+(?:(?:\\+|%3A)[a-zA-Z0-9_-]+)*"
  oauth_resource      = var.oauth_loopback_api_domain == null ? "" : "resource=https%3A%2F%2F${replace(var.oauth_loopback_api_domain, ".", "\\.")}%2Fmcp"

  # Clients order the fields differently. Eight complete fields and eight distinct
  # required keys leave no room for extra or duplicate parameters. A client can
  # add prompt=consent as the last field or the one before it.
  oauth_authorization = concat(
    ["^(?:[^&]+&){7}(?:prompt=consent&[^&]+|[^&]+(?:&prompt=consent)?)\\z"],
    [for field in [
      "response_type=code",
      local.oauth_client,
      "state=[a-zA-Z0-9_-]+",
      "code_challenge=[a-zA-Z0-9_-]{43}",
      "code_challenge_method=S256",
      local.oauth_callback,
      local.oauth_scope,
      local.oauth_resource,
    ] : "(?:^|&)${field}(?:&|\\z)"],
  )

  # Better Auth serializes the signed login and consent parameters in a different
  # order. Five fields precede the optional prompt. It also signs the sorted list
  # of parameter names, which includes prompt only when the request contains it.
  oauth_web_prefix = "^(?:[^&]+&){5}(?:prompt=consent&)?"
  oauth_signed_fields = [
    "^(?:[^&]+&){2}${local.oauth_scope}&state=[a-zA-Z0-9_-]+&",
    "^(?:[^&]+&){4}${local.oauth_client}&",
    "${local.oauth_web_prefix}${local.oauth_pkce}&",
    "${local.oauth_web_prefix}(?:[^&]+&){2}${local.oauth_resource}&exp=[0-9]{10}&ba_iat=[0-9]{13}&",
    "${local.oauth_web_prefix}(?:[^&]+&){5}ba_param=ba_iat&ba_param=ba_param&ba_param=client_id&ba_param=code_challenge&ba_param=code_challenge_method&ba_param=exp&",
    "^(?:[^&]+&){5}(?:prompt=consent&(?:[^&]+&){11}ba_param=prompt&|(?:[^&]+&){11})ba_param=redirect_uri&ba_param=resource&ba_param=response_type&ba_param=scope&ba_param=state&",
  ]
  oauth_signature = "^(?:[^&]+&){5}(?:prompt=consent&(?:[^&]+&){17}|(?:[^&]+&){16})sig=(?:[a-zA-Z0-9]|%2[BF]){43}%3D"
  oauth_continuation = concat(
    ["^response_type=code&${local.oauth_callback}&"],
    local.oauth_signed_fields,
    ["${local.oauth_signature}\\z"],
  )

  oauth_query_patterns = var.oauth_loopback_api_domain == null ? [] : (local.oauth_web ? local.oauth_continuation : local.oauth_authorization)

  # Only the consent action can append the selected scopes. Word boundaries
  # require a space between names and rule out a leading space. Better Auth
  # still checks the selection against the signed request and registration.
  oauth_scope_name = "(?:openid|offline_access|profile|openjii:(?:api:)?(?:read|write))"
  oauth_selection  = "(?:,\"scope\":\"\\b(?: ?\\b${local.oauth_scope_name}){1,7}\")?"

  # The JSON prefix has no ampersands, so the signed field positions stay the same.
  oauth_body_prefixes = {
    "/api/v1/auth/oauth2/public-client-prelogin" = "^\\{\"client_id\":\"(?:https://${local.oauth_host}(?:/${local.oauth_segment})+|${local.oauth_registered_id})\",\"oauth_query\":\"response_type=code&"
    "/api/v1/auth/oauth2/consent"                = "^\\{\"accept\":(?:true|false),\"oauth_query\":\"response_type=code&"
  }
  oauth_json_patterns = {
    for path, prefix in local.oauth_body_prefixes : path => concat(
      [prefix, "^[^&]+&${local.oauth_callback}&"],
      local.oauth_signed_fields,
      ["${local.oauth_signature}\"${endswith(path, "/consent") ? local.oauth_selection : ""}\\}\\z"],
    )
  }

  # Token requests repeat the local callback in a URL-encoded form.
  # Clients order the fields differently. Six complete fields and six distinct
  # required keys leave no room for extra or duplicate parameters.
  oauth_token_path = "/api/v1/auth/oauth2/token"
  oauth_token_fields = [
    "grant_type=authorization_code",
    "code=[a-zA-Z0-9]{32}",
    # URLSearchParams serializes a tilde as %7E. It counts as one PKCE character.
    "code_verifier=(?:[a-zA-Z0-9._~-]|%7E){43,128}",
    local.oauth_client,
    local.oauth_callback,
    local.oauth_resource,
  ]
  oauth_body_patterns = merge(local.oauth_json_patterns, {
    (local.oauth_token_path) = concat(
      ["^(?:[^&]+&){5}[^&]+\\z"],
      [for field in local.oauth_token_fields : "(?:^|&)${field}(?:&|\\z)"],
    )
  })

  # Each override and its blocking rule come from the same entry. OpenNext
  # never changes the managed action for request bodies.
  oauth_guards = {
    for guard in [
      {
        name     = "BlockMetadataQuery"
        priority = 2
        managed  = "EC2MetaDataSSRF_QUERYARGUMENTS"
        label    = "EC2MetaDataSSRF_QueryArguments"
        body     = false
        routes   = [for method, path in local.oauth_routes : { method = method, path = path, patterns = local.oauth_query_patterns }]
      },
      {
        name     = "BlockMetadataBody"
        priority = 3
        managed  = "EC2MetaDataSSRF_BODY"
        label    = "EC2MetaDataSSRF_Body"
        body     = true
        routes   = [for path, patterns in local.oauth_body_patterns : { method = "POST", path = path, patterns = patterns }]
      }
    ] : guard.name => guard if var.oauth_loopback_api_domain != null && (!guard.body || var.service_name == "backend")
  }
  priority_shift = length(local.oauth_guards)
}
