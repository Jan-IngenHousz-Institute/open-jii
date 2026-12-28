# dr-failover

**Use this when** eu-central-1 is down and openJII has to run from the disaster recovery (DR) stack
in eu-west-1, or for a drill of that.

A person applies `infrastructure/env/dr` by hand, in the AWS account of the environment it stands in
for: prod's for a failover and for the game day, dev's for a drill against dev. The steps are in the order they happen. A drill does
1, 2 and 5, and skips 3 and 4, because those take the real site off prod.

## 1. Create the state bucket, once and ahead of time

Nothing else creates the bucket DR's state goes in, and `tofu init` fails without it. It stays empty
until the first apply, and it lives in `eu-west-1` so an outage of `eu-central-1` does not reach it.

Sign in as an admin of the account DR will run in, which is prod's for a failover and for the game
day. `<PROFILE>` is your AWS CLI profile for that account.

```bash
export AWS_PROFILE=<PROFILE>
export BUCKET=open-jii-terraform-state-dr

aws sts get-caller-identity --query Account --output text

aws s3api create-bucket --bucket "$BUCKET" --region eu-west-1 \
  --create-bucket-configuration LocationConstraint=eu-west-1

aws s3api put-public-access-block --bucket "$BUCKET" --region eu-west-1 \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

aws s3api put-bucket-versioning --bucket "$BUCKET" --region eu-west-1 \
  --versioning-configuration Status=Enabled
```

Check the account ID that `get-caller-identity` prints before you run the rest. S3 encrypts new
buckets by default, so that needs no command.

Then check it:

```bash
aws s3api get-bucket-location --bucket "$BUCKET"
aws s3api get-bucket-versioning --bucket "$BUCKET" --region eu-west-1
aws s3api get-public-access-block --bucket "$BUCKET" --region eu-west-1
```

They print `eu-west-1`, `Enabled` and four times `true`.

### A drill in dev's account

Bucket names are unique across all of AWS, so dev's account needs a bucket of its own. Create it with
`BUCKET=open-jii-terraform-state-dr-drill` and dev's profile, then point the root at it:

```bash
tofu init -reconfigure -backend-config="bucket=open-jii-terraform-state-dr-drill"
```

Run `tofu init -reconfigure` without the override afterwards, so the next run uses the real bucket
again.

## 2. Create DR and check it

From `infrastructure/env/dr`, with prod's values in `terraform.tfvars`:

```bash
tofu init
tofu plan -out=dr.tfplan
tofu apply dr.tfplan
```

Then give DR's backend an address to send email through, as [Email](#email) describes. Its tasks do
not start without one.

```bash
tofu output cloudfront_distributions
```

It prints the id and the `*.cloudfront.net` domain of the web, API and docs distributions. The pages
and the API answer on those domains. Signing in through the web page does not work yet, because its
cookies belong to `openjii.org`; ask the API for a code instead, as [Email](#email) shows.

## 3. Move traffic to DR

CloudFront gives a domain to one distribution at a time, so DR's distributions start without the
public domains, and this step moves them. The commands use `openjii.org`.

1. Note which distributions hold the domains now. The way back needs these ids:

   ```bash
   aws cloudfront list-distributions --query \
     "DistributionList.Items[?Aliases.Quantity>\`0\`].[Id,Aliases.Items]" --output json
   ```

2. Move each domain to DR's distribution, with the ids from `tofu output`. The old distribution can
   stay enabled:

   ```bash
   aws cloudfront associate-alias --alias openjii.org --target-distribution-id <WEB_ID>
   aws cloudfront associate-alias --alias www.openjii.org --target-distribution-id <WEB_ID>
   aws cloudfront associate-alias --alias api.openjii.org --target-distribution-id <API_ID>
   aws cloudfront associate-alias --alias docs.openjii.org --target-distribution-id <DOCS_ID>
   ```

3. Straight afterwards, apply with `enable_dns_cutover = true`. The plan adds no domain CloudFront
   would refuse, and it takes over the four DNS records prod created.
4. Open `https://openjii.org` and sign in.

Do not release to prod while DR serves the site. Prod's configuration still claims the domains.

## 4. Move traffic back to prod

DR's state now holds DNS records prod needs. Applying `enable_dns_cutover = false` or destroying DR
would delete them and take the site down, so take them out of DR's state first.

1. Move each domain back with the `associate-alias` commands above and the ids you noted at the
   start of "Move traffic to DR".
2. Forget the records without deleting them:

   ```bash
   tofu state rm 'module.route53.aws_route53_record.cloudfront_record' \
     'module.route53.aws_route53_record.www_cname'
   ```

3. Release to prod with `deploy_infrastructure` on. Its plan changes the DNS records back to prod's
   distributions.
4. Check that `https://openjii.org` answers from prod before you touch DR.

## 5. Destroy DR

DR and prod prove they own `api.openjii.org` with the same DNS record. Prod's certificate needs it to
renew, so forget it before every destroy, drills included:

```bash
tofu state rm 'module.route53.aws_route53_record.regional_cert_validation["api.openjii.org"]'
```

`tofu destroy` still stops on the resources the modules protect: the S3 buckets, the web app's
DynamoDB table and the Aurora cluster. They have to be removed by hand.

## Email

Researchers sign in with a code the backend emails, so DR's backend needs a working SMTP address
before traffic moves to it. OpenTofu never holds that address. It lives in `openjii-ses-secrets-dr` in eu-west-1,
which OpenTofu creates empty and `pnpm secrets:ses-smtp dr` fills. The sender addresses reach the
backend as plain environment variables, so the address is the only value to set.

`pnpm secrets:ses-smtp dr` uses the `openjii-prod` profile, `openjii-dev` with `--copy-from dev`, and
`--aws-profile` picks another. The commands below use `<domain_name>` for the domain DR serves,
`openjii.org` in a failover.

### While prod's SES still works, and in a drill

OpenTofu creates DR's secret empty, and ECS starts no backend task while a secret it reads has no
value, so set the address straight after DR's first apply.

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

### When prod's SES is down too

When SES in eu-central-1 is down as well, DR needs an SES identity of its own. That identity is
`mail-dr.<domain_name>`, so its DNS records share no name with those of prod's `mail.<domain_name>`,
and mail comes from `auth@mail-dr.<domain_name>` while DR uses it.

Keep this order, so DR's backend can send a sign-in code before anyone is sent to it:

1. Apply `env/dr` with `enable_ses_cutover = true` and `enable_dns_cutover` still `false`. This
   creates the identity for `mail-dr.<domain_name>` in eu-west-1, its SMTP user `dr-ses-smtp-user`,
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

6. Only once the code has arrived, move the site to DR as [step 3](#3-move-traffic-to-dr) describes.

At failback, delete every key of the SMTP user before applying with `enable_ses_cutover = false` or
destroying DR. Either removes the user, and IAM refuses to delete a user that still has a key:

```bash
for id in $(aws iam list-access-keys --user-name dr-ses-smtp-user --profile openjii-prod \
  --query 'AccessKeyMetadata[].AccessKeyId' --output text); do
  aws iam delete-access-key --user-name dr-ses-smtp-user --access-key-id "$id" --profile openjii-prod
done
```
