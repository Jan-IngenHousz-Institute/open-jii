variable "service_name" {
  description = "Base name for the service"
  type        = string
}

variable "environment" {
  description = "Environment name"
  type        = string
}

variable "rate_limit_action" {
  description = "Action for requests over the general or read limit. Options are block and count."
  type        = string
  default     = "block"

  validation {
    condition     = contains(["block", "count"], var.rate_limit_action)
    error_message = "rate_limit_action must be block or count."
  }
}

variable "rate_limit" {
  description = "Rate limit for requests per 5-minute period from a single IP"
  type        = number
  default     = 500
}

variable "read_rate_limit" {
  description = "A higher rate limit per 5-minute period from a single IP for GET and POST requests whose URI path matches path_regex, such as the reads a live page repeats; a read too long for a URL goes by POST. path_regex must match no write route. rate_limit then counts every other request. Null keeps rate_limit for every request."
  type = object({
    limit      = number
    path_regex = string
  })
  default = null

  validation {
    condition     = var.read_rate_limit == null || !can(regex("(^|[^\\\\])\\([^?]", var.read_rate_limit.path_regex))
    error_message = "AWS WAF refuses a regex with a capturing group; write each group as (?:...)."
  }
}

variable "enable_mcp_rate_limit" {
  description = "Enable the Authorization and source IP rate rules for POST /mcp."
  type        = bool
  default     = false
}

variable "mcp_rate_limit" {
  description = "Blocking rate limit for POST /mcp requests per Authorization header value in a 60-second window."
  type        = number
  default     = 60
  nullable    = false

  validation {
    condition     = var.mcp_rate_limit >= 10 && var.mcp_rate_limit <= 2000000000 && floor(var.mcp_rate_limit) == var.mcp_rate_limit
    error_message = "mcp_rate_limit must be an integer between 10 and 2000000000."
  }
}

variable "mcp_ip_rate_limit" {
  description = "Blocking rate limit for POST /mcp requests per source IP in a 60-second window."
  type        = number
  default     = 600
  nullable    = false

  validation {
    condition     = var.mcp_ip_rate_limit >= 10 && var.mcp_ip_rate_limit <= 2000000000 && floor(var.mcp_ip_rate_limit) == var.mcp_ip_rate_limit
    error_message = "mcp_ip_rate_limit must be an integer between 10 and 2000000000."
  }
}

variable "protected_request_headers" {
  description = "Lowercase header names whose values WAF replaces in the web ACL's outputs."
  type        = list(string)
  default     = []
  nullable    = false

  validation {
    condition = length(var.protected_request_headers) <= 100 && alltrue([
      for name in var.protected_request_headers : can(regex("^[!#$%&'*+.^_\\x60|~a-z0-9-]{1,64}$", name))
    ])
    error_message = "Supply at most 100 lowercase HTTP header names, each 1 to 64 characters long."
  }
}

variable "blocked_countries" {
  description = "List of country codes to block (ISO 3166-1 alpha-2)"
  type        = list(string)
  default     = []
}

variable "log_retention_days" {
  description = "Number of days to retain WAF logs"
  type        = number
  default     = 365
}

variable "tags" {
  description = "A map of tags to assign to resources"
  type        = map(string)
  default     = {}
}

variable "managed_rules_excluded_paths" {
  description = "List of URI path prefixes to exclude from all managed rule groups via scope-down. Use for trusted proxied origins (e.g. PostHog /ingest) whose payloads would otherwise trigger false positives."
  type        = list(string)
  default     = []
}

variable "large_body_bypass_routes" {
  description = "List of route configurations that should bypass the SizeRestrictions_BODY rule from AWSManagedRulesCommonRuleSet"
  type = list(object({
    search_string         = string
    positional_constraint = string
    method                = string
  }))
  default = []

  validation {
    condition = alltrue([
      for route in var.large_body_bypass_routes : contains([
        "EXACTLY", "STARTS_WITH", "ENDS_WITH", "CONTAINS", "CONTAINS_WORD"
      ], route.positional_constraint)
    ])
    error_message = "positional_constraint must be one of: EXACTLY, STARTS_WITH, ENDS_WITH, CONTAINS, CONTAINS_WORD"
  }

  validation {
    condition = alltrue([
      for route in var.large_body_bypass_routes : contains([
        "GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"
      ], route.method)
    ])
    error_message = "method must be one of: GET, POST, PUT, DELETE, PATCH, HEAD, OPTIONS"
  }
}

variable "count_generic_rfi_query_and_body" {
  description = "On every route of this ACL, the GenericRFI query and body rules switch from block to count so native OAuth clients can send loopback redirect URIs (RFC 8252)."
  type        = bool
  default     = false
}

variable "file_upload_routes" {
  description = "Routes whose request bodies are files, by method and a path_regex anchored at both ends. There the core rule set's script body rule only counts, since compressed file bytes can hold `</`. Every other route still blocks on it, except /mcp on a backend ACL with allow_agents."
  type = list(object({
    method     = string
    path_regex = string
  }))
  default = []

  validation {
    condition = alltrue([
      for route in var.file_upload_routes : contains([
        "GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"
      ], route.method)
    ])
    error_message = "method must be one of: GET, POST, PUT, DELETE, PATCH, HEAD, OPTIONS"
  }

  validation {
    condition = alltrue([
      for route in var.file_upload_routes : startswith(route.path_regex, "^") && endswith(route.path_regex, "$") && !strcontains(route.path_regex, "|")
    ])
    error_message = "path_regex must start with ^, end with $ and hold no |: an alternation can match paths outside the anchors, so list each route on its own."
  }

  validation {
    condition = alltrue([
      for route in var.file_upload_routes : !can(regex("(^|[^\\\\])\\([^?]", route.path_regex))
    ])
    error_message = "AWS WAF refuses a regex with a capturing group; write each group as (?:...)."
  }
}

variable "allow_agents" {
  description = "Let AI apps sign in with a local callback and send code, HTML and file paths in tool calls. Only for the backend and OpenNext ACLs."
  type        = bool
  default     = false
}

variable "allow_page_regeneration" {
  description = "Let OpenNext's page regeneration requests through NoUserAgent_HEADER: HEAD requests with Next's x-prerender-revalidate header. Every other request without a User-Agent is still blocked."
  type        = bool
  default     = false
}

variable "enable_bot_control" {
  description = "Enable AWS Managed Bot Control rule set. Adds ~$10/month + $1/million requests."
  type        = bool
  default     = false
}

variable "bot_control_inspection_level" {
  description = "Inspection level for Bot Control rule set. COMMON detects common bots, TARGETED adds advanced detection for targeted bots."
  type        = string
  default     = "COMMON"

  validation {
    condition     = contains(["COMMON", "TARGETED"], var.bot_control_inspection_level)
    error_message = "bot_control_inspection_level must be either COMMON or TARGETED."
  }
}

variable "large_body_max_size" {
  description = "Maximum body size in bytes allowed for large body bypass routes (default: 128KB = 131072 bytes)"
  type        = number
  default     = 131072 # 128KB

  validation {
    condition     = var.large_body_max_size > 8192
    error_message = "large_body_max_size must be greater than 8192 bytes (8KB)."
  }

  validation {
    condition     = var.large_body_max_size <= 21474836480
    error_message = "large_body_max_size must be less than or equal to 20GB (21474836480 bytes) due to CloudFront limits."
  }
}
