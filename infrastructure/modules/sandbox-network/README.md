# Sandbox network module

A network for code we did not write. It has no route to the internet or to the platform's network, its
DNS answers AWS names only, and its connections and lookups are logged.

The macro and calibration sandboxes run in one, `module.sandbox_network` in each environment. A
second kind of sandbox gets its own copy of the module, because a DNS firewall covers a whole network.
Give the copy its own `name`, `cidr_block` and `flow_log_name_prefix`, since resource names come from
them.

## What it creates

- **The network.** One subnet in each zone, with no internet gateway, no NAT gateway and no peering.
- **A security group per client.** Each name in `clients` gets a group with no inbound rule and
  outbound HTTPS to the endpoints only, so clients cannot reach each other.
- **Endpoints for ECR and CloudWatch Logs.** They come from [`vpc-endpoints`](../vpc-endpoints) and
  carry its policies, which accept this account only.
- **A DNS firewall.** It answers `*.<region>.amazonaws.com`, `*.vpce.amazonaws.com` and
  `*.<region>.compute.internal`, and returns NXDOMAIN for every other name. It fails closed. Security
  groups do not filter lookups, so without it code could send data out in the names it looks up.
- **Logs.** Flow logs go to `/vpc/<flow_log_name_prefix>-flow-logs-<env>` and lookups to
  `/vpc/<name>-dns-queries-<env>`. AWS does not log a lookup it answers from its cache, so a repeated
  lookup can appear once. Use the log to see which names were asked for, not how often.

`subnet_ids` waits for the firewall, the logs and the endpoints, so nothing starts in the network
before they exist.

## Usage

```hcl
module "sandbox_network" {
  source = "../../modules/sandbox-network"

  aws_region  = var.aws_region
  environment = var.environment
  name        = "sandbox"
  cidr_block  = "10.60.0.0/20"

  clients = ["macro-sandbox", "calibration-sandbox"]

  flow_log_name_prefix = "macro-sandbox"
  log_retention_days   = 30
}
```

Every environment's platform network uses 10.0.0.0/16. Keep `cidr_block` clear of it, since AWS
cannot peer networks whose ranges overlap.
