# store-answers

**No uptime has arrived from the serving store for five minutes.** The CloudWatch agent on the
store's instance scrapes ClickHouse's Prometheus endpoint (port 9363) every minute and ships its
uptime, so the series stops when ClickHouse stops answering, or when the instance or the agent
stops. While ClickHouse is the cause, the pipelines cannot write to the store and nothing can read
from it. The deploy's database migrations fail too, since they migrate the store first, and that
holds back the backend and web deploys; see
[Shipping a Postgres change while the store is down](#shipping-a-postgres-change-while-the-store-is-down).

A change to the instance's user data replaces the instance, so an apply that changes it fires this
alert for the few minutes the new instance takes to boot.

If `store-memory` and `store-disk` are still reporting, the instance is up and the cause is
ClickHouse or the agent's shipping of its scrape. If all three went quiet together, the instance or
the agent is.

## What people see meanwhile

Every user of dev and production reads from the store, and so do the public metrics. Only device
pages have a fallback of their own.

- **Device pages keep working.** A request whose store read fails, or takes more than 5 seconds, is
  read again from the warehouse, so each request can wait up to 5 seconds first.
- **Experiment data pages fail.** Tables, charts and dashboards show errors until the store answers
  or you move their readers. A store that hangs holds each read for 35 seconds before it fails.
- **The public metrics go stale, then disappear.** Each backend task keeps the last figures it read
  for up to seven hours. After that, or as soon as the task restarts, the landing page has none to
  show. The activity figures on Home and on the list cards go the same way. An experiment's overview
  keeps the figures it counted last, or shows none.

If the store will not be back within a few minutes, move its readers first and repair it after.

## Move readers back to the warehouse

The flag `store-experiment-reads` decides where an environment reads. Dev and production share it, in
one PostHog project, with one condition set each. Remove only the set of the environment whose store
is down. Disabling the flag would move the other environment too.

1. In [PostHog's feature flags](https://eu.posthog.com/project/80726/feature_flags), open
   `store-experiment-reads` and edit its release conditions. Remove the set where `environment`
   equals `prod`, or `dev` if dev's store is the one down. Leave the other set and save. A run of
   the **DEV Release Workflow** or the **OpenTofu Workflow** that is running or queued applies its
   own commit's `flags.json`, which can put the set back. Cancel each one whose **OpenTofu Apply**
   job has not started, including one waiting for an approval in `approval-gate`, which would also
   hold up step 4's run. Never cancel one that is applying: let it finish, then check as in step 3,
   and make this edit again if the header says `store`.
2. Wait a minute, since the backend keeps each flag answer for 60 seconds.
3. Reload an experiment's data page in that environment and find the browser's request to
   `/api/v1/experiments/<id>/tables`. Its `x-data-source` response header says `warehouse` once the
   switch has worked. A failed request proves neither store nor warehouse, and only a successful
   answer whose header says `warehouse` confirms the switch. Reload after another minute, and if it
   still fails, leave the flag alone until you have
   [read the backend's error](backend-5xx.md#read-the-errors) for that request. If it is missing,
   the server put the listing in the page: keep the tab in view and in use, and the page asks within
   30 seconds.
4. Open a pull request that removes the same group from `infrastructure/modules/posthog/flags.json`,
   and merge it before anything else applies dev's infrastructure. Merging is not enough: the dev
   run it starts applies no infrastructure until a reviewer gives that approval, so ask for it.
   Every dev apply puts back what the file says, for production as well. It can follow the merge of
   any change, since a failed dev deploy leaves its infrastructure changes to the next one, and the
   **DEV Release Workflow** and the **OpenTofu Workflow** apply it when run by hand. Production's
   releases leave the flag alone.

The public metrics follow more slowly. Old figures, or none, for ten minutes or more do not mean the
switch failed, so go by step 3. Each backend task moves on its own and keeps its old answer while
PostHog is unreachable, its first read may come back empty while the warehouse starts, and the
landing page is cached for five minutes at a time. If the figures stay old, start one update of
`Metrics-DLT-Pipeline-<ENV>`, which fills the tables they come from.

On the warehouse, reads are slower, rows cannot be filtered by flag, and a measurement the lakehouse
holds twice shows twice.

## Move readers back to the store

1. Wait until the store answers and its feed has caught up, or people miss the rows that arrived
   during the outage. Quiet feed alerts do not show that. Do the check in
   [Running it](procedures/serving-store-reload.md#running-it) for each of `measurements`,
   `macro_results`, `uploads` and `device_events`, and the one in
   [Metadata sheets](procedures/serving-store-reload.md#metadata-sheets) for the sheets. Those
   checks can pass although the store refused rows, which the feed records in `store.feed_rejects`.
   Run the query in [store-feed-rejects](store-feed-rejects.md#work-the-chain-in-order), reaching
   back to the start of the outage, and follow that runbook for any rows before you move readers
   back.
2. Put the group back in `flags.json` and merge, which applies it once a reviewer approves, as in
   step 4 above. If that pull request never merged, close it and add the set back in PostHog:
   `environment` equals `prod` or `dev`, at 100%.
3. Check as in step 3 above. The header now says `store`. If the request stays missing, an open
   request to `/tables/changes` says the same, since only a page on the store makes it.

## Work the chain in order

**1. Is the instance running?**

```bash
aws ec2 describe-instances --filters Name=tag:Name,Values=openjii-serving-store-<env> \
  --query 'Reservations[].Instances[].[InstanceId,State.Name]' --output text
aws ec2 describe-instance-status --include-all-instances --instance-ids <instance-id>
```

A failed system status check is a problem with AWS's host. Simplified automatic recovery moves the
instance to another host by itself and reports `AWS_EC2_SIMPLIFIED_AUTO_RECOVERY_SUCCESS` or
`AWS_EC2_SIMPLIFIED_AUTO_RECOVERY_FAILURE` in the AWS Health Dashboard; it does not run during AWS
service events. If recovery failed or nothing happened, stop and start the instance. It keeps its
private address and its data volume.

A failed instance status check is the operating system. Read the console with
`aws ec2 get-console-output --instance-id <instance-id> --latest --output text`, which also works
when Session Manager cannot connect, then reboot the instance.

**2. Is ClickHouse running?** Open a session with `aws ssm start-session --target <instance-id>`:

```bash
systemctl status clickhouse-server
sudo journalctl -u clickhouse-server --since "1 hour ago"
sudo journalctl -k --since "1 hour ago" | grep -i "out of memory"
```

ClickHouse's error log is also in the CloudWatch log group `/aws/ec2/openjii-serving-store-<env>`,
stream `clickhouse-server.err.log`, which needs no session.

**3. Is the data volume mounted?** The service does not start without it.

```bash
findmnt /var/lib/clickhouse
```

Nothing mounted after a boot usually means the volume did not attach within the ten minutes systemd
waits for it, and the service does not try again by itself. Check the attachment with
`aws ec2 describe-volumes --filters Name=tag:Name,Values=openjii-serving-store-<env>-data`. A volume
that is not attached is attached by rerunning the infrastructure deploy, which owns the attachment.
If you moved readers by hand, merge the `flags.json` pull request before you rerun dev's, which would
undo the switch.
Once it is attached, run `sudo systemctl start clickhouse-server`, which mounts the volume first.

**4. Does it answer on the instance?**

```bash
curl -s http://127.0.0.1/ping
curl -s http://127.0.0.1:9363/metrics | grep '^ClickHouseAsyncMetrics_Uptime '
```

`Ok.` from the first and an uptime line from the second, with the alert still firing, means the
agent is the break. Its errors are in `/opt/aws/amazon-cloudwatch-agent/logs/amazon-cloudwatch-agent.log`.

## Shipping a Postgres change while the store is down

1. Migrate Postgres alone, with `skip_store_migrations` ticked. The run logs
   `ClickHouse migrations skipped on request`.
   - Dev: run the **Database Migrations Workflow** for the ref.
   - Prod: run the **PROD Release Workflow** from the release branch with `deploy_app` set to
     `migration` and `deploy_infrastructure` off. It waits for an approval in `prod-approval`.
2. Run the environment's release workflow with `deploy_app` set to `backend,web`, which deploys
   both without running the migrations again. On dev, untick `deploy_infrastructure`, which is on by
   default and would undo a switch made by hand that `flags.json` does not hold yet.

Once the store answers again, migrate once more the same way without the tick, so the store
catches up. A later deploy migrates only when `@repo/database` changed, so it may not.

## Closing

Close once uptime datapoints arrive in `OpenJII/ServingStore` again, and name what stopped: the host,
the server, the mount or the agent.
