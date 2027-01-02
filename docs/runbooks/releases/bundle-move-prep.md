# Bundle move preparation

The release that prepares the Databricks bundle to own the pipelines and jobs does two things that need a person. It moves the three pipelines off legacy publishing mode, which cannot be undone. It also moves the classic pipelines and the store reload from wheels installed by their cluster policies to wheels in their own environment. Run it on dev first and on prod in a release of its own. The move itself follows once this release has run on both environments.

## Before the release

1. Confirm that the environment's `DATABRICKS_GHA_CLIENT_ID` is the application id of `github-cicd-service-principal-<env>`. The release gives that principal `CAN_MANAGE` on every pipeline and job and `CAN_USE` on the three cluster policies.
2. Confirm that each of the three pipelines has run an update in the last 60 days, which the migration requires.
3. On dev, pick a weekday. Stop Centrum and macro in the next section only once the 07:30 run of `Pipeline-Hours-DEV` has finished and no run or retry of it is pending or active, because inside the hours that job starts any pipeline it finds stopped. Finish the apply, any rerun and the Verify steps before 19:00, Amsterdam time, when the job stops the pipelines.

## During the release

1. Stop Centrum and the macro pipeline before approving the OpenTofu apply, and wait until both are `IDLE`. The migration expects the pipeline to be stopped when the flag lands ([migrate to the default publishing mode](https://docs.databricks.com/aws/en/ldp/migrate-to-dpm)). The metrics pipeline gets the flag too, and its scheduler starts it every hour, so pause the schedule of `Metrics-Pipeline-Scheduler-<ENV>` and wait until that job has no active or pending run and the pipeline is `IDLE` as well. Pause it only once the release has made its plan, because a plan made while the schedule is paused sets it back to running. Start no store reload other than the one in Verify step 3, and dispatch no `DLT pipeline full-refresh`, from here until the Verify steps pass. Confirm before approving that neither has an active or pending run, in Databricks or as a workflow run still waiting: either could start on a cluster whose policy no longer installs the wheels.
2. Approve the OpenTofu apply. It adds `pipelines.enableDPMForExistingPipeline` to the three pipelines, moves the wheels into the pipelines' environment and the store reload's task.
3. Start Centrum and macro while the apply runs, each once `databricks pipelines get <pipeline-id> -o json | jq '.spec.configuration["pipelines.enableDPMForExistingPipeline"]'` prints `"true"`, with `databricks pipelines start-update <pipeline-id>`. OpenTofu waits up to 20 minutes for a continuous pipeline to reach `RUNNING` and fails the apply after that, so do not wait for a stopped pipeline to start by itself. Their first update runs the migration. Once the apply has finished, run `Metrics-Pipeline-Scheduler-<ENV>` by hand, and resume its schedule when that run has completed.
4. Nothing under `apps/data` changes, so on dev change detection skips the Databricks deploy, and the new CLI and its plan check would first run on an unrelated change. Run `DEV Release Workflow` with `deploy_infrastructure` unticked and `deploy_app=databricks` once the merge's run has finished. A prod release deploys every app, Databricks included, so it needs nothing extra.

## Verify

1. `databricks api get /api/2.0/pipelines/<pipeline-id> | jq '{effective_publishing_mode, target: .spec.target}'` shows `DEFAULT_PUBLISHING_MODE` for all three pipelines. `target` stays as it was: the migration changes the mode, and the [bundle move](bundle-owns-workloads.md) replaces `target` with `schema`.
2. Centrum and macro run their flows, gold tables advance, and the metrics run completes.
3. On dev, run `Serving-Store-Reload-DEV` for one experiment as the [reload procedure](../procedures/serving-store-reload.md#running-it) describes, once the feed has caught up after Centrum's restart. A run that gets past its imports proves its task installs the wheels.
4. The Databricks deploy passes its plan check and uploads the four wheels to `artifacts/.internal`.
5. From the web app, upload a file to an experiment you own and export its data. Each starts a run of `Data-Upload-Job-<ENV>` or `Data-Export-Job-<ENV>`, which shows that the backend finds both jobs by name.

## If something fails

The publishing-mode migration has no rollback, so fix forward.

If the apply stops partway, on an error or on the 20-minute wait, run the release again and approve what is left. Until it has finished, start a pipeline only if it shows the flag, and start no store reload. A rerun plans afresh, and its apply sets the paused metrics schedule back to running. Pause it again when that apply finishes, and keep it paused until the manual run has completed. If the next scheduled metrics run starts before then, it starts the pipeline itself, so check the scheduler's run history before starting the manual run. OpenTofu updates the scheduler only after the metrics pipeline, so the pipeline has its flag by then and that run is its first update in the new mode: check that it completes, in place of the manual run. The flag and the wheels reach a pipeline in one update, so a pipeline that shows the flag has its wheels, and one that does not may start under a policy that no longer installs them.

If Centrum or macro fails to import `openjii`, `enrich` or `data_repair`, the wheel change is the cause. Revert the `environment_dependencies`, task `libraries` and policy `libraries` change on main and release it. The flag stays, and the migration completes on the next update.

If the Databricks deploy fails its plan check, nothing was applied. The step names the keys that would have been deleted, recreated or duplicated.
