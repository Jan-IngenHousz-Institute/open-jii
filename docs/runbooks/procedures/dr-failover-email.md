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
value, so set the address straight after DR's first apply. While SES in eu-central-1 still works,
DR's backend sends through it. Copy the primary environment's address into DR's secret, then
redeploy DR's backend:

```bash
pnpm secrets:ses-smtp dr --copy-from prod
aws ecs update-service --cluster backend-cluster-dr --service backend-dr --force-new-deployment \
  --region eu-west-1 --profile openjii-prod
```

A drill against dev copies dev's address with `--copy-from dev` and redeploys with
`--profile openjii-dev`. The copy carries the primary environment's current access key, so after
[rotating](rotate-a-secret.md) that key, copy it again before deleting the older one.

## During a failover

When SES in eu-central-1 is down as well, DR needs an SES identity of its own. Keep this order, so
DR's backend can send a sign-in code before anyone is sent to it:

1. Apply `env/dr` with `enable_ses_cutover = true` and `enable_dns_cutover` still `false`. This
   creates the identity for `mail.<domain_name>` in eu-west-1, its SMTP user `dr-ses-smtp-user`,
   and the identity's records in the prod zone. Prod's identity already holds records under several
   of the same names, such as the SPF and DMARC records of `mail.<domain_name>`, and the SES module
   does not overwrite records, so Route53 can refuse them and stop the apply.
2. Check that the account can send from eu-west-1. SES starts every region in its sandbox, where it
   sends only to verified addresses, so production access must have been granted there in advance:

   ```bash
   aws sesv2 get-account --region eu-west-1 --profile openjii-prod --query ProductionAccessEnabled
   ```

3. Set DR's address from a new key of its SMTP user. The command derives the SMTP password for
   eu-west-1 and prints only the key id:

   ```bash
   aws iam create-access-key --user-name dr-ses-smtp-user --profile openjii-prod |
     pnpm secrets:ses-smtp dr
   ```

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

At failback, delete that key, with the id the command printed, before applying with
`enable_ses_cutover = false`. That apply removes the SMTP user, and IAM refuses to delete a user that
still has a key:

```bash
aws iam delete-access-key --user-name dr-ses-smtp-user --access-key-id <id> --profile openjii-prod
```
