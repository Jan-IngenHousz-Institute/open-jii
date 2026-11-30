# Bundle owns the pipelines and jobs

The release that moves the three pipelines and seven jobs from OpenTofu into the Databricks bundle has one step a person does by hand: binding each live resource to its bundle key, so the bundle adopts it and creates nothing. It is one-way in state. Run it on dev first, and on prod in a release that carries nothing else large.

## Before the release

1. The preparation release ([bundle-move-prep](bundle-move-prep.md)) is live on this environment, and all three pipelines report `effective_publishing_mode` as `DEFAULT_PUBLISHING_MODE`.
2. The backend triggers uploads and exports by job name.
3. On dev, stop merging changes under `apps/data` until the deploy in step 5 of the next section has finished.
4. On dev, once before the first bind, run `DEV Release Workflow` from this branch with `deploy_infrastructure` unticked and `deploy_app=databricks`. CI validates and plans the bundle as its own principal, and the plan check stops the run at the ten workloads that are not bound yet, so nothing deploys. A failure before that check, such as a lookup the CI principal cannot resolve, is fixed before binding.
5. `databricks --version` prints 1.23.0, the CLI that CI runs, so the state the binds write is the state CI reads.

## Bind and release

Work from the release ref in `apps/data`, signed in to the environment's workspace as yourself.

1. Export the two code versions and validate.

   ```text
   export BUNDLE_VAR_centrum_code_version=$(git rev-parse --short=12 HEAD:./src/pipelines/centrum)
   export BUNDLE_VAR_macro_code_version=$(git rev-parse --short=12 HEAD:./src/pipelines/macros)
   databricks bundle validate -t <env>
   ```

2. Write down the id of each of the ten workloads below, then bind each key to its id and read the diff each bind prints. A bind writes bundle state under the new root and changes nothing else. A swapped id plans as an update too, so a bind whose diff changes `name` has the wrong id: unbind it and bind the right one.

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

3. Run `databricks bundle plan -t <env>`. Each of the ten keys shows `update` or `skip`, and none shows `create`, `delete` or `recreate`. Each key's `.permissions` shows one `create`, because a bind records the resource and not its permissions, and the permissions it sets are the ones the resource already has. The updates are the ones the move makes: notebook paths and wheels under the new root, the code version, the dropped `pipeline.*` keys and publishing-mode flag, and on dev the metrics pipeline leaving development mode and the macro pipeline dropping the start versions it never read.
4. Merge the pull request on dev, or start the release on prod. Approve the OpenTofu apply only if its plan forgets the ten modules, replaces the backend's task definition, which loses the two job ids, updates the node principal's rule set, where OpenTofu's principal loses its User role, and destroys nothing else.
5. The Databricks deploy follows the apply. It uploads to the new root and updates the ten resources in place, and Centrum and macro each restart once. If the deploy does not finish green, run the environment's release workflow again at once with `deploy_infrastructure` unticked and `deploy_app=databricks`: between the apply and the deploy nothing manages the pipelines, and a rerun with the infrastructure ticked plans again and, on prod, waits for another approval.

## Verify

1. `databricks bundle summary -t <env>` lists the ids written down in step 2, each under its own key.
2. Centrum and macro are running a new update and the gold tables advance.
3. A second deploy plans `skip` for every key.
4. From the web app, an upload and an export both run.
5. `Project-Transfer-Job-<ENV>` still has its table trigger, and the next heartbeat run reports costs.
6. The new root's permissions show the CI principal and the node principal only.
7. A week after the release, delete the old `/Workspace/Shared/.bundle/open-jii/<env>` folder. Until then it holds the notebooks and wheels from before the move. It is also the only copy of the `data_hackathon_2026` notebooks that every workspace user can open, so copy them somewhere users can reach first if anyone still uses them.

## If something fails

Before step 4, `databricks bundle deployment unbind <key> -t <env>` undoes a bind and touches only state.

After the apply there is no way back to OpenTofu, so roll forward. A pipeline that fails to start names what it could not find, usually a notebook path or a wheel, and the next deploy carries the fix. The bundle keeps the wheels of earlier deploys, so a pipeline that restarts before its update lands still finds the ones it was set to.

If a prod release reaches the Databricks deploy before the binds, the plan check stops it at the ten workloads, which keep running on their last settings. Bind as in step 2 and run the deploy again as in step 5.

From this release on, reject any OpenTofu plan that adds a `databricks_pipeline` or a `databricks_job`. A ref from before the move still defines all ten in OpenTofu, which no longer has them in state, so it would create ten more beside the live ones, pointing at the old Shared paths. Once the move is live on prod, delete the release branches cut before it, so none of them is released by mistake.
