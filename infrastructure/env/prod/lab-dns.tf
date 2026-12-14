# lab.openjii.org is served from openJII Lab's own AWS account
# (243111812735). The NS record was created by hand on 2026-11-13 and adopted on
# 2026-11-20.
moved {
  from = module.lab_subdomain_delegation
  to   = module.lab_subdomain_delegation[0]
}

locals {
  lab_parent_types = toset(flatten([for parent in data.aws_route53_records.lab_parent : [for record in parent.resource_record_sets : record.type]]))
  lab_published    = contains(local.lab_parent_types, "A") && contains(local.lab_parent_types, "AAAA")
  lab_transfer     = !var.lab_rollback && (var.lab_stage == "handoff" || (local.lab_aliases && !local.lab_published))
  lab_aliases      = var.lab_stage == "live"
  lab_delegated    = !contains(["handoff", "live"], var.lab_stage)
}

# Literal names keep the evidence reads independent of resources in this apply.
data "aws_ssm_parameter" "lab_import" {
  count           = local.lab_transfer ? 1 : 0
  name            = "/lab/prod/import"
  with_decryption = true
  lifecycle {
    postcondition {
      condition = self.type == "SecureString" && try(
        jsondecode(self.value).verified == true &&
        self.version == var.lab_import_version && timecmp(plantimestamp(), jsondecode(self.value).expires) < 0, false
      )
      error_message = "Forward DNS changes require verified, unexpired import evidence."
    }
  }
}

data "aws_ssm_parameter" "lab_release" {
  count = local.lab_transfer ? 1 : 0
  name  = "/lab/prod/released"
  lifecycle {
    postcondition {
      condition = try(
        (
          jsondecode(self.value).stage == "imported" &&
          jsondecode(self.value).importVersion == data.aws_ssm_parameter.lab_import[0].version &&
          jsondecode(self.value).sha == jsondecode(data.aws_ssm_parameter.lab_import[0].value).sha &&
          jsondecode(self.value).image == jsondecode(data.aws_ssm_parameter.lab_import[0].value).image
        ), false
      )
      error_message = "Forward changes require the deployed import at the approved version."
    }
  }
}

data "aws_ecs_service" "lab_candidate" {
  count        = local.lab_transfer ? 1 : 0
  cluster_arn  = "arn:aws:ecs:${var.aws_region}:${data.aws_caller_identity.current.account_id}:cluster/lab-cluster-prod"
  service_name = "lab-prod"
  lifecycle {
    postcondition {
      condition     = self.running_count > 0 && self.running_count == self.desired_count && try(self.task_definition == jsondecode(data.aws_ssm_parameter.lab_release[0].value).web, false)
      error_message = "Confirm the released Lab task is running before withdrawing production DNS."
    }
  }
}

# Read the parent before the apply. A single plan must never swap NS and aliases.
data "aws_route53_records" "lab_parent" {
  count      = var.lab_stage == "off" ? 0 : 1
  zone_id    = module.route53.route53_zone_id
  name_regex = "(?i)^lab[.]${replace(var.domain_name, ".", "[.]")}[.]?$"

  lifecycle {
    postcondition {
      condition     = !local.lab_delegated || var.lab_rollback || contains([for r in self.resource_record_sets : r.type], "NS")
      error_message = "Restoring a missing delegation requires an explicit rollback."
    }
    postcondition {
      condition = var.lab_stage == "handoff" ? (
        var.lab_rollback ? !contains([for r in self.resource_record_sets : r.type], "NS") :
        alltrue([for r in self.resource_record_sets : !contains(["A", "AAAA"], r.type)])
        ) : alltrue([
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
