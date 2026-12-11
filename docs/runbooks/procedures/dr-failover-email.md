# dr-failover-email

**Keeps sign-in by email working when openJII fails over to the DR stack in eu-west-1.** Researchers
sign in with a code the backend emails, so DR's backend needs a working SMTP address before traffic
moves to it. OpenTofu never holds that address. It lives in `openjii-ses-secrets-dr` in eu-west-1,
which OpenTofu creates empty and `pnpm secrets:ses-smtp dr` fills. The sender addresses reach the
backend as plain environment variables, so the address is the only value to set.

DR runs in the AWS account of the environment it stands in for: prod's for a failover and for the
game day, dev's for a drill against dev. `pnpm secrets:ses-smtp dr` uses the `openjii-prod` profile,
`openjii-dev` with `--copy-from dev`, and `--aws-profile` picks another. The commands below use `<domain_name>` for the domain DR serves,
`openjii.org` in a failover.

## Before a failover, and in a drill

OpenTofu creates DR's secret empty, and ECS starts no backend task while a secret it reads has no
value, so set the address straight after DR's first apply. That apply cannot complete on today's
stack: DR's distributions claim the primary environment's domain names, which CloudFront refuses
while the primary's exist ([OJD-2871](https://linear.app/openjii/issue/OJD-2871)).

DR's other secrets, for auth, Databricks, Contentful and Mailchimp, need nothing here. DR reads the
primary environment's through the replicas Secrets Manager keeps of them in eu-west-1, which follow
every rotation and stay readable while eu-central-1 is down.

While SES in eu-central-1 still works, DR's backend sends through it. Copy the primary
environment's address into DR's secret, then redeploy DR's backend:

```bash
pnpm secrets:ses-smtp dr --copy-from prod
aws ecs update-service --cluster backend-cluster-dr --service backend-dr --force-new-deployment \
  --region eu-west-1 --profile openjii-prod
```

A drill against dev sets `primary_environment = "dev"` in DR's tfvars, so DR reads dev's replicas.
DR's tfvars then also take dev's Databricks inputs: the workspace host, the service principal's
client id, the job and warehouse ids, and `databricks_catalog_name = "open_jii_dev"`, which
otherwise defaults to prod's catalog. The drill copies dev's address with `--copy-from dev`, and
runs the `aws` commands in this section with `--profile openjii-dev`. The copy carries the primary
environment's current access key, and running tasks keep the address they started with. So after
[rotating](rotate-a-secret.md) that key, copy it again, redeploy DR's backend, and delete the older
key only once the new deployment has replaced the old tasks:

```bash
deployment=$(aws ecs update-service --cluster backend-cluster-dr --service backend-dr \
  --force-new-deployment --region eu-west-1 --profile openjii-prod \
  --query "service.deployments[?status=='PRIMARY'].id" --output text)
aws ecs wait services-stable --cluster backend-cluster-dr --services backend-dr \
  --region eu-west-1 --profile openjii-prod
aws ecs describe-services --cluster backend-cluster-dr --services backend-dr --region eu-west-1 \
  --profile openjii-prod --query "services[0].deployments[?id=='$deployment'].rolloutState" --output text
```

The last command prints `COMPLETED` once that has happened. Anything else means the deployment
rolled back and the old tasks still hold the older key, so keep it.

## During a failover

When SES in eu-central-1 is down as well, DR needs an SES identity of its own. These steps cannot be
followed on today's DR stack:

- Step 1 creates records under names prod's identity already holds, such as the SPF and DMARC
  records of `mail.<domain_name>`, and the SES module does not overwrite records
  ([OJD-2868](https://linear.app/openjii/issue/OJD-2868)).
- Step 5 needs DR's API before the cutover. DR's distributions claim the same domain names as
  prod's, which CloudFront refuses while prod's exist, and DR's load balancer has no certificate for
  the `*.cloudfront.net` name ([OJD-2871](https://linear.app/openjii/issue/OJD-2871)).

Once both are fixed, keep this order, so DR's backend can send a sign-in code before anyone is sent
to it:

1. Apply `env/dr` with `enable_ses_cutover = true` and `enable_dns_cutover` still `false`. This
   creates the identity for `mail.<domain_name>` in eu-west-1, its SMTP user `dr-ses-smtp-user`,
   and the identity's records in the prod zone.
2. Check that the account can send from eu-west-1. SES starts every region in its sandbox, where it
   sends only to verified addresses, so production access must have been granted there in advance:

   ```bash
   aws sesv2 get-account --region eu-west-1 --profile openjii-prod --query ProductionAccessEnabled
   ```

3. Set DR's address from a new key of its SMTP user. IAM gives a user two keys at most, so first
   list the keys it holds, and delete with `aws iam delete-access-key` any that DR's secret does not
   name. The first time through it names none of them, since it still holds the primary
   environment's address. On a repeat, the lookup below prints the key it names.

   ```bash
   aws iam list-access-keys --user-name dr-ses-smtp-user --profile openjii-prod
   ```

   The command derives the SMTP password for eu-west-1 and prints only the key id:

   ```bash
   aws iam create-access-key --user-name dr-ses-smtp-user --profile openjii-prod |
     pnpm secrets:ses-smtp dr
   ```

   If the command fails after the key was made, the key's secret half is gone. Print only the key id
   DR's secret names, never the whole address, which holds the SMTP password:

   ```bash
   aws secretsmanager get-secret-value --secret-id openjii-ses-secrets-dr --region eu-west-1 \
     --profile openjii-prod |
     jq -r '.SecretString | fromjson | .AUTH_EMAIL_SERVER | capture("^smtp://(?<id>[^:]+):").id'
   ```

   If it names the new key, the write landed. If it names another key, delete the new key and repeat
   this step. If it prints nothing, the read failed and proves nothing, so run it again before
   deleting any key.

4. Redeploy DR's backend, as above, and wait for the new tasks to run.
5. Ask DR's backend for a sign-in code for an address you can read. DNS still points at prod, so
   go through the domain of DR's API distribution, the `*.cloudfront.net` name CloudFront lists for
   it:

   ```bash
   curl -fsS -X POST "https://<DR API distribution domain>/api/v1/auth/email-otp/send-verification-otp" \
     -H "content-type: application/json" -H "origin: https://<domain_name>" \
     -d '{"email":"<your address>","type":"sign-in"}'
   ```

   The backend answers without an error even when it has no address to send through, so wait for
   the email itself.

6. Only once the code has arrived, apply with `enable_dns_cutover = true`.

At failback, delete every key of the SMTP user before applying with `enable_ses_cutover = false` or
destroying DR. Either removes the user, and IAM refuses to delete a user that still has a key:

```bash
for id in $(aws iam list-access-keys --user-name dr-ses-smtp-user --profile openjii-prod \
  --query 'AccessKeyMetadata[].AccessKeyId' --output text); do
  aws iam delete-access-key --user-name dr-ses-smtp-user --access-key-id "$id" --profile openjii-prod
done
```
