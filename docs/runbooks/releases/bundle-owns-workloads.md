# Bundle owns the pipelines and jobs

The release that moves the three pipelines and their jobs, seven of them and on dev also `Pipeline-Hours-DEV`, from OpenTofu into the Databricks bundle has one step a person does by hand: binding each live resource to its bundle key, so the bundle adopts it and creates nothing. It is one-way in state. Run it on dev first, and on prod in a release that carries nothing else large.

## Before the release

1. The preparation release ([bundle-move-prep](bundle-move-prep.md)) is live on this environment, and all three pipelines report `effective_publishing_mode` as `DEFAULT_PUBLISHING_MODE`.
2. The backend triggers uploads and exports by job name.
3. On dev, stop merging changes under `apps/data` until the deploy in step 5 of the next section has finished.
4. On dev, pick a weekday, with the release started after 07:30 and the Verify steps done before 19:00, Amsterdam time. Outside those hours `Pipeline-Hours-DEV` stops Centrum and macro, and Verify needs them running.
5. On dev, once before the first bind, push this branch's head as `test/bundle-owns-workloads`, because the `dev` environment takes deployments only from `main` and `test/*`. Run `DEV Release Workflow` from it with `deploy_infrastructure` unticked and `deploy_app=databricks`, and delete the branch afterwards. CI validates and plans the bundle as its own principal, and the plan check stops the run at the workloads that are not bound yet, so nothing deploys. A failure before that check, such as a lookup the CI principal cannot resolve, is fixed before binding. On prod, once before the first bind, run `PROD Release Workflow` the same way from the release ref. It waits for the prod approval and stops at the same check, and because it names an app it labels no pull request and completes no ticket.
6. `databricks --version` prints 1.23.0, the CLI that CI runs, so the state the binds write is the state CI reads.
7. Read the rule set of `node-service-principal-<env>`, in the account console under the principal's permissions or with the API. The account id is the `DATABRICKS_ACCOUNT_ID` secret, and `system.access.audit` also carries it.

   ```text
   databricks api get "/api/2.0/preview/accounts/access-control/rule-sets?name=accounts/<account-id>/servicePrincipals/<node-app-id>/ruleSets/default&etag="
   ```

   The release replaces it with one grant: the User role for `github-cicd-service-principal-<env>`, which the bundle needs to deploy with the node principal as run-as. OpenTofu's grants can go, because its principal is an account admin and sets no run-as once the jobs leave it. So can a person's User grant, which is only needed to save a pipeline or job that runs as the node principal by hand. Add any other principal that still relies on its grant to `databricks_access_control_rule_set.node_service_principal`, in `infrastructure/foundation/<env>`.

## Bind and release

Work from the release ref in `apps/data`, signed in to the environment's workspace as yourself, a workspace admin, with Python's `build` package installed for the wheels.

1. Export the two code versions and validate.

   ```text
   export BUNDLE_VAR_centrum_code_version=$(git rev-parse --short=12 HEAD:./src/pipelines/centrum)
   export BUNDLE_VAR_macro_code_version=$(git rev-parse --short=12 HEAD:./src/pipelines/macros)
   databricks bundle validate -t <env>
   ```

2. Write down the id of each workload below, then bind each key to its id and read the diff each bind prints. A bind writes bundle state under the new root and changes nothing else. Every job's diff also shows `deployment`, `edit_mode: UI_LOCKED` and `format`, and every pipeline's shows `deployment`, which the bundle sets on whatever it manages. A swapped id plans as an update too, so a bind whose diff changes `name` has the wrong id: unbind it and bind the right one.

   ```text
   databricks pipelines list-pipelines -o json | jq -r '.[] | "\(.name)\t\(.pipeline_id)"'
   databricks jobs list -o json | jq -r '.[] | "\(.settings.name)\t\(.job_id)"'
   databricks bundle deployment bind <key> <id> -t <env>
   ```

   | Key                          | Name                                 |
   | ---------------------------- | ------------------------------------ |
   | `centrum`                    | `Centrum-DLT-Pipeline-<ENV>`         |
   | `macro`                      | `Macro-Execution-DLT-Pipeline-<ENV>` |
   | `metrics`                    | `Metrics-DLT-Pipeline-<ENV>`         |
   | `metrics_pipeline_scheduler` | `Metrics-Pipeline-Scheduler-<ENV>`   |
   | `metrics_heartbeat_export`   | `Metrics-Heartbeat-Export-<ENV>`     |
   | `centrum_backup`             | `Centrum-Backup-Job-<ENV>`           |
   | `data_upload`                | `Data-Upload-Job-<ENV>`              |
   | `data_export`                | `Data-Export-Job-<ENV>`              |
   | `project_transfer`           | `Project-Transfer-Job-<ENV>`         |
   | `serving_store_reload`       | `Serving-Store-Reload-<ENV>`         |
   | `pipeline_hours`             | `Pipeline-Hours-DEV`, on dev only    |

3. List the id each key is bound to and compare it with the ids written down in step 2. Every key shows the id of the workload whose name it has, on dev eleven and on prod ten. A swapped pair, such as the upload and export jobs, also plans as two updates, so this is the last check before step 4 rewrites them. A key with the wrong id is unbound and bound again as in step 2.

   ```text
   databricks bundle summary -t <env> -o json | jq -r '.resources | to_entries[] | .key as $t | .value | to_entries[] | "\($t).\(.key)\t\(.value.id)"'
   ```

   Then run `databricks bundle plan -t <env>`. Each key shows `update` or `skip`, and none shows `create`, `delete` or `recreate`. Each key's `.permissions` shows one `create`, because a bind records the resource and not its permissions, and the permissions it sets are the ones the resource already has. The updates are the ones the move makes: notebook paths and wheels under the new root, the code version, the dropped `pipeline.*` keys and publishing-mode flag, and on dev the metrics pipeline leaving development mode and the macro pipeline dropping the start versions it never read.

4. Merge the pull request on dev, or start the release on prod. The foundation's apply runs first: approve it only if it sets the node principal's rule set and changes nothing else. Approve the OpenTofu apply only if its plan forgets the workloads' modules, ten of them and on dev an eleventh for `Pipeline-Hours-DEV`, replaces the backend's task definition, which loses the two job ids, and destroys nothing else.
5. The Databricks deploy follows the apply. It uploads to the new root and updates the bound resources in place, and Centrum and macro each restart once. If the deploy does not finish green, fix the cause and run the environment's release workflow again at once from the same ref, with `deploy_infrastructure` unticked and every app selected: `deploy_app` empty on prod, `deploy_all` ticked on dev. On dev, rerun before anything else merges, because the rerun deploys whatever `main` holds by then. Between the apply and the deploy nothing manages the pipelines, and a rerun with the infrastructure ticked plans again. A failed bundle deploy also skips the two sandbox deploys, so a rerun with `deploy_app=databricks` repairs the bundle but leaves both sandboxes on the old version, and on prod it syncs no Linear release and labels no pull request. On prod the rerun waits for the prod approval.

## Verify

1. `databricks bundle summary -t <env>` lists the ids written down in step 2, each under its own key.
2. `databricks api get /api/2.0/pipelines/<pipeline-id> | jq '{effective_publishing_mode, schema: .spec.schema, target: .spec.target}'` shows `DEFAULT_PUBLISHING_MODE`, `schema` set and no `target` for all three pipelines.
3. Centrum and macro are running a new update and the gold tables advance.
4. A second deploy plans `skip` for every key.
5. From the web app, an upload and an export both run.
6. `Project-Transfer-Job-<ENV>` still has its table trigger, and the next heartbeat run reports costs.
7. The new root's permissions show the CI principal and the node principal only.
8. On dev, save a setting of one pipeline in the UI as yourself and set it back. The [store feed runbook](../store-feed-stalled.md) relies on that save when minutes matter. If Databricks refuses it, add the people who need it to the node principal's rule set before the prod release.
9. A week after the release, delete the old `/Workspace/Shared/.bundle/open-jii/<env>` folder. Until then it holds the notebooks and wheels from before the move. It is also the only copy of the `data_hackathon_2026` notebooks that every workspace user can open, so copy them somewhere users can reach first if anyone still uses them.

## If something fails

Before step 4, `databricks bundle deployment unbind <key> -t <env>` undoes a bind and touches only state.

After the apply there is no way back to OpenTofu, so roll forward. A pipeline that fails to start names what it could not find, usually a notebook path or a wheel, and the next deploy carries the fix. The bundle keeps the wheels of earlier deploys, so a pipeline that restarts before its update lands still finds the ones it was set to.

If a prod release reaches the Databricks deploy before the binds, the plan check stops it at the unbound workloads, which keep running on their last settings. Bind and check as in steps 2 and 3, then rerun the release as in step 5.

From this release on, reject any OpenTofu plan that adds a `databricks_pipeline` or a `databricks_job`. A ref from before the move still defines them all in OpenTofu, which no longer has them in state, so it would create a second set beside the live ones, pointing at the old Shared paths. Once the move is live on prod, delete the release branches cut before it, so none of them is released by mistake.
