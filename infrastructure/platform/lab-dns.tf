# lab.openjii.org is served from openJII Lab's own AWS account
# (243111812735). The NS record was created by hand on 2026-11-13 and adopted on
# 2026-11-20.
# Only the environment that owns the root domain sets it.
module "lab_subdomain_delegation" {
  source         = "../modules/route53-delegation"
  count          = length(var.lab_zone_name_servers) > 0 ? 1 : 0
  parent_zone_id = module.route53.route53_zone_id
  subdomain      = "lab.${var.domain_name}"
  ttl            = 3600
  name_servers   = var.lab_zone_name_servers
}
