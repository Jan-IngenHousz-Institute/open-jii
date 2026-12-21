locals {
  # Only an explicit API domain on the corresponding ACL enables the desktop flow.
  oauth_guard    = var.oauth_loopback_api_domain == null ? [] : [1]
  priority_shift = length(local.oauth_guard)
  oauth_web      = var.service_name == "opennext"
  oauth_routes = local.oauth_web ? {
    GET  = "^(/(en-US|de-DE))?/(login|oauth/consent)\\z"
    POST = "^/(en-US|de-DE)/oauth/consent\\z"
  } : { GET = "/api/v1/auth/oauth2/authorize" }

  # Each condition matches the original query. The 200-character WAF limit requires
  # splitting the checks. The OAuth provider still verifies the client and signature.
  loopback_port  = "(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])"
  oauth_callback = "redirect_uri=http%3A%2F%2F(?:127\\.0\\.0\\.1|localhost)%3A${local.loopback_port}%2Fcallback"
  oauth_client   = "client_id=https%3A%2F%2F(?:[a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,}(?:%2F[.a-zA-Z0-9_-]+)+"
  oauth_pkce     = "code_challenge=[a-zA-Z0-9_-]{43}&code_challenge_method=S256"
  oauth_scope    = "scope=[a-zA-Z0-9_-]+(?:(?:\\+|%3A)[a-zA-Z0-9_-]+)*"
  oauth_resource = var.oauth_loopback_api_domain == null ? "" : "resource=https%3A%2F%2F${replace(var.oauth_loopback_api_domain, ".", "\\.")}%2Fmcp"

  # Clients place state before PKCE or after the callback. Require exactly six
  # fields before scope and reject trailing fields.
  oauth_authorization = [
    "^response_type=code&${local.oauth_client}&",
    "&state=[a-zA-Z0-9_-]+&",
    "&${local.oauth_pkce}&",
    "&${local.oauth_callback}&",
    "^(?:[^&]+&){6}${local.oauth_scope}(?:&prompt=consent)?&${local.oauth_resource}\\z",
  ]

  # Better Auth serializes the signed login and consent parameters in a different
  # order. Five fields precede the optional prompt. It also signs the sorted list
  # of parameter names, which includes prompt only when the request contains it.
  oauth_web_prefix = "^(?:[^&]+&){5}(?:prompt=consent&)?"
  oauth_continuation = [
    "^response_type=code&${local.oauth_callback}&",
    "^(?:[^&]+&){2}${local.oauth_scope}&state=[a-zA-Z0-9_-]+&",
    "^(?:[^&]+&){4}${local.oauth_client}&",
    "${local.oauth_web_prefix}${local.oauth_pkce}&",
    "${local.oauth_web_prefix}(?:[^&]+&){2}${local.oauth_resource}&exp=[0-9]{10}&ba_iat=[0-9]{13}&",
    "${local.oauth_web_prefix}(?:[^&]+&){5}ba_param=ba_iat&ba_param=ba_param&ba_param=client_id&ba_param=code_challenge&ba_param=code_challenge_method&ba_param=exp&",
    "^(?:[^&]+&){5}(?:prompt=consent&(?:[^&]+&){11}ba_param=prompt&|(?:[^&]+&){11})ba_param=redirect_uri&ba_param=resource&ba_param=response_type&ba_param=scope&ba_param=state&",
    "^(?:[^&]+&){5}(?:prompt=consent&(?:[^&]+&){17}|(?:[^&]+&){16})sig=(?:[a-zA-Z0-9]|%2[BF]){43}%3D\\z",
  ]

  oauth_query_patterns = var.oauth_loopback_api_domain == null ? [] : (local.oauth_web ? local.oauth_continuation : local.oauth_authorization)
}
