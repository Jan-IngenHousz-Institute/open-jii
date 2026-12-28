output "cloudfront_distributions" {
  description = "DR's distributions: the ids the cutover moves the domains to, and the names that reach them before it"
  value = {
    web  = { id = module.opennext.cloudfront_distribution_id, domain = module.opennext.cloudfront_domain_name }
    api  = { id = module.backend_cloudfront.cloudfront_distribution_id, domain = module.backend_cloudfront.cloudfront_distribution_domain_name }
    docs = { id = module.docs_cloudfront.distribution_id, domain = module.docs_cloudfront.cloudfront_distribution_domain_name }
  }
}
