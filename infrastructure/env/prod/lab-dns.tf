# lab.openjii.org is served from openJII Lab's own AWS account
# (243111812735). The NS record was created by hand on 2026-11-13 and adopted on
# 2026-11-20.
moved {
  from = module.lab_subdomain_delegation
  to   = module.lab_subdomain_delegation[0]
}

locals {
  lab_aliases   = var.lab_stage == "live"
  lab_delegated = !contains(["handoff", "live"], var.lab_stage)
}

# Read the parent before the apply. A single plan must never swap NS and aliases.
data "aws_route53_records" "lab_parent" {
  count      = contains(["off", "handoff"], var.lab_stage) ? 0 : 1
  zone_id    = module.route53.route53_zone_id
  name_regex = "(?i)^lab[.]${replace(var.domain_name, ".", "[.]")}[.]?$"

  lifecycle {
    postcondition {
      condition = alltrue([
        for record in self.resource_record_sets :
        local.lab_aliases ? record.type != "NS" : !contains(["A", "AAAA"], record.type)
      ])
      error_message = "Apply handoff alone and confirm the parent has no Lab delegation or address records before changing DNS direction."
    }
  }
}

module "lab_subdomain_delegation" {
  count          = local.lab_delegated ? 1 : 0
  source         = "../../modules/route53-delegation"
  parent_zone_id = module.route53.route53_zone_id
  subdomain      = "lab.${var.domain_name}"
  ttl            = 3600
  name_servers = [
    "ns-1325.awsdns-37.org",
    "ns-402.awsdns-50.com",
    "ns-1802.awsdns-33.co.uk",
    "ns-628.awsdns-14.net",
  ]
}
