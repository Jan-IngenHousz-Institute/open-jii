locals {
  sign_in_paths = var.service_name == "opennext" ? "^(?:/[a-z]{2}-[A-Z]{2})?/(?:login|register|oauth/consent)/?$" : "^/api/v1/auth/"

  # Where an agent's tool call may carry code or HTML.
  agent_script_paths = var.allow_agents && var.service_name != "opennext" ? ["^/mcp$"] : []

  # The managed rules read a local callback as a request for instance metadata. They also
  # read code, HTML and file paths in an agent's tool call as attacks. Each label is counted,
  # then blocked again outside the paths that expect it. The server never requests the
  # callback, and it fetches app metadata only from public addresses.
  agent_guards = !var.allow_agents ? {} : {
    for priority, guard in concat(
      [
        { name = "BlockMetadataQuery", managed = "EC2MetaDataSSRF_QUERYARGUMENTS", label = "EC2MetaDataSSRF_QueryArguments", paths = local.sign_in_paths },
        { name = "BlockMetadataBody", managed = "EC2MetaDataSSRF_BODY", label = "EC2MetaDataSSRF_Body", paths = var.service_name == "opennext" ? local.sign_in_paths : "^/(?:api/v1/auth/|mcp$)" },
      ],
      # BlockScriptBodyRule replaces this guard where file upload routes are set: each would
      # block what the other accepts.
      [
        for paths in local.agent_script_paths :
        { name = "BlockScriptBody", managed = "CrossSiteScripting_BODY", label = "CrossSiteScripting_Body", paths = paths }
        if length(var.file_upload_routes) == 0
      ],
      var.service_name == "opennext" ? [] : [
        { name = "BlockFilePathBody", managed = "GenericLFI_BODY", label = "GenericLFI_Body", paths = "^/mcp$" },
        # The Python MCP SDK sends discovery, token and refresh requests without a User-Agent.
        { name = "BlockMissingUserAgent", managed = "NoUserAgent_HEADER", label = "NoUserAgent_Header", paths = "^/(?:\\.well-known/|api/v1/auth/|mcp$)" },
      ],
    ) : guard.name => merge(guard, { priority = priority + 3 })
  }
  # One priority each for BlockMetadataAddress, the guards and BlockScriptBodyRule, where they exist.
  priority_shift = (var.allow_agents ? length(local.agent_guards) + 1 : 0) + (length(var.file_upload_routes) > 0 ? 1 : 0)

  # Link-local metadata services stay blocked on every path, also when the address is encoded twice.
  metadata_address = "169\\.254\\.[0-9]|fd00:ec2|metadata\\.google|0xa9fe|2852039166"
}
