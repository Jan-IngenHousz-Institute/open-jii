# Objects only one environment holds gained a count when the two roots merged (OJD-2127). These keep
# them at their addresses in that environment's state; elsewhere the old address is empty and the
# block does nothing. Delete this file once both environments have applied it.
moved {
  from = module.posthog
  to   = module.posthog[0]
}

moved {
  from = module.pipeline_hours
  to   = module.pipeline_hours[0]
}

moved {
  from = module.dev_subdomain_delegation
  to   = module.dev_subdomain_delegation[0]
}

moved {
  from = module.lab_subdomain_delegation
  to   = module.lab_subdomain_delegation[0]
}
