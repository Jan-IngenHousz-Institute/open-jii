import { load } from "js-yaml";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(appRoot, "../..");
const deployWorkflowPath = path.join(repoRoot, ".github/workflows/deploy-docs.yml");
const orchestratorWorkflowPath = path.join(repoRoot, ".github/workflows/deploy.yml");
const prWorkflowPath = path.join(repoRoot, ".github/workflows/pr.yml");
const docsPackagePath = path.join(appRoot, "package.json");

function workflowSteps(workflow, job) {
  const steps = workflow.jobs?.[job]?.steps;
  assert.ok(Array.isArray(steps), `workflow job ${job} has no steps`);
  return steps;
}

function stepByName(steps, name) {
  const step = steps.find((candidate) => candidate.name === name);
  assert.ok(step, `workflow step not found: ${name}`);
  return step;
}

function renderRunScript(script) {
  assert.equal(typeof script, "string");
  return script
    .replaceAll("${{ env.DOCS_BUCKET }}", "fixture-bucket")
    .replaceAll("${{ inputs.environment }}", "dev")
    .replaceAll("${{ steps.get-sha.outputs.sha }}", "fixture-sha");
}

function runBash(script, { cwd, env }) {
  return spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", "-c", script], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

function outputMap(contents) {
  return new Map(
    contents
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const separator = line.indexOf("=");
        return [line.slice(0, separator), line.slice(separator + 1)];
      }),
  );
}

async function writeFakeAws(binDirectory) {
  const fakeAws = path.join(binDirectory, "aws");
  await writeFile(
    fakeAws,
    [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      'printf \'%s\\n\' "$*" >> "$FAKE_AWS_LOG"',
      'if [[ "$1" == "s3" && "$2" == "sync" && "$3" == s3://* ]]; then',
      '  case "$FAKE_AWS_MODE" in',
      "    capture-error) exit 42 ;;",
      "    capture-empty) exit 0 ;;",
      "    capture-populated)",
      '      mkdir -p "$4"',
      "      printf 'previous site\\n' > \"$4/index.html\"",
      "      exit 0",
      "      ;;",
      "  esac",
      "fi",
      "exit 0",
      "",
    ].join("\n"),
  );
  await chmod(fakeAws, 0o755);
}

async function probeArchiveScript(archiveScript) {
  for (const mode of ["capture-error", "capture-empty", "capture-populated"]) {
    const root = await mkdtemp(path.join(os.tmpdir(), `openjii-docs-${mode}-`));
    try {
      const binDirectory = path.join(root, "bin");
      const awsLog = path.join(root, "aws.log");
      const githubOutput = path.join(root, "github-output");
      const uploadProbe = path.join(root, "upload-probe");
      await mkdir(binDirectory);
      await writeFile(awsLog, "");
      await writeFile(githubOutput, "");
      await writeFakeAws(binDirectory);

      const result = runBash(`${archiveScript}\nprintf 'upload-reached\\n' >> "$UPLOAD_PROBE"`, {
        cwd: root,
        env: {
          FAKE_AWS_LOG: awsLog,
          FAKE_AWS_MODE: mode,
          GITHUB_OUTPUT: githubOutput,
          PATH: `${binDirectory}:${process.env.PATH}`,
          UPLOAD_PROBE: uploadProbe,
        },
      });
      const outputs = outputMap(await readFile(githubOutput, "utf8"));
      assert.equal(outputs.get("artifact_name"), "docs-rollback-dev-fixture-sha");

      if (mode === "capture-error") {
        assert.notEqual(result.status, 0, "rollback mirror error must fail the step");
        await assert.rejects(readFile(uploadProbe), { code: "ENOENT" });
      } else {
        assert.equal(result.status, 0, result.stderr);
        assert.equal((await readFile(uploadProbe, "utf8")).trim(), "upload-reached");
        assert.equal(outputs.get("archived"), mode === "capture-empty" ? "false" : "true");
        if (mode === "capture-populated") {
          assert.equal(outputs.get("archive"), "docs-rollback-dev-fixture-sha.tar.gz");
        } else {
          assert.equal(outputs.has("archive"), false);
        }
      }
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  }
}

async function probeUploadScript(uploadScript) {
  const root = await mkdtemp(path.join(os.tmpdir(), "openjii-docs-upload-"));
  try {
    const binDirectory = path.join(root, "bin");
    const buildDirectory = path.join(root, "apps/docs/out");
    const awsLog = path.join(root, "aws.log");
    const githubOutput = path.join(root, "github-output");
    await mkdir(binDirectory);
    await mkdir(buildDirectory, { recursive: true });
    await Promise.all([
      writeFile(path.join(buildDirectory, "index.html"), "<html></html>"),
      writeFile(path.join(buildDirectory, "asset.js"), "export {};"),
      writeFile(path.join(buildDirectory, "sitemap.xml"), "<urlset />"),
      writeFile(path.join(buildDirectory, "robots.txt"), "User-agent: *"),
      writeFile(awsLog, ""),
      writeFile(githubOutput, ""),
    ]);
    await writeFakeAws(binDirectory);

    const result = runBash(uploadScript, {
      cwd: root,
      env: {
        FAKE_AWS_LOG: awsLog,
        FAKE_AWS_MODE: "upload",
        GITHUB_OUTPUT: githubOutput,
        PATH: `${binDirectory}:${process.env.PATH}`,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(outputMap(await readFile(githubOutput, "utf8")).get("uploaded"), "true");

    const commands = (await readFile(awsLog, "utf8")).trim().split("\n");
    assert.equal(commands.filter((line) => line.startsWith("s3 rm ")).length, 1);
    assert.equal(commands.filter((line) => line.startsWith("s3 sync ")).length, 3);
    assert.equal(
      commands.some((line) => line.startsWith("s3 cp ")),
      false,
    );

    const deleteClasses = commands.find((line) => line.startsWith("s3 rm "));
    assert.match(deleteClasses, /--recursive/);
    for (const pattern of ["*.html", "*.xml", "*.txt"]) {
      assert.ok(deleteClasses.includes(`--include ${pattern}`));
    }

    const syncs = commands.filter((line) => line.startsWith("s3 sync "));
    const staticAssets = syncs.find((line) => line.includes("max-age=31536000"));
    const html = syncs.find((line) => line.includes("max-age=0, must-revalidate"));
    const text = syncs.find((line) => line.includes("max-age=86400"));
    assert.ok(staticAssets?.includes("--delete"));
    for (const pattern of ["*.html", "*.xml", "*.txt"]) {
      assert.ok(staticAssets.includes(`--exclude ${pattern}`));
    }
    assert.ok(html?.includes("--exclude * --include *.html"));
    assert.equal(html.includes("*.xml"), false);
    assert.equal(html.includes("*.txt"), false);
    assert.ok(text?.includes("--exclude * --include *.xml --include *.txt"));
    assert.equal(text.includes("*.html"), false);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

const deployWorkflow = load(await readFile(deployWorkflowPath, "utf8"));
const deploySteps = workflowSteps(deployWorkflow, "deploy-docs");
const buildStep = stepByName(deploySteps, "Build Documentation Site");
const archiveStep = stepByName(deploySteps, "Archive Current Site (Rollback Artifact)");
const artifactStep = stepByName(deploySteps, "Upload Rollback Artifact");
const uploadStep = stepByName(deploySteps, "Upload Documentation to S3");
const summaryStep = stepByName(deploySteps, "Deployment Summary");
assert.ok(deploySteps.indexOf(archiveStep) < deploySteps.indexOf(uploadStep));
assert.equal(artifactStep.with?.["if-no-files-found"], "error");
assert.match(summaryStep.run, /steps\.rollback-archive\.outputs\.artifact_name/);

// Turbo hides a variable it does not list from the build, and would reuse an export made without it.
const turbo = JSON.parse(await readFile(path.join(repoRoot, "turbo.json"), "utf8"));
for (const name of Object.keys(buildStep.env)) {
  assert.ok(turbo.tasks.build.env.includes(name), `turbo.json does not pass ${name} to the build`);
}
assert.equal(
  buildStep.env.PLATFORM_HAS_PRODUCT_PAGE,
  "${{ vars.PLATFORM_HAS_PRODUCT_PAGE }}",
  "deploy-docs.yml does not pass PLATFORM_HAS_PRODUCT_PAGE to the build",
);

await probeArchiveScript(renderRunScript(archiveStep.run));
await probeUploadScript(renderRunScript(uploadStep.run));

const orchestratorWorkflow = load(await readFile(orchestratorWorkflowPath, "utf8"));
const orchestratorJobs = orchestratorWorkflow.jobs;
const neededOutputs = {
  "deploy-backend": "backend_needed",
  "deploy-frontend": "frontend_needed",
  "deploy-databricks": "databricks_needed",
};

// A prerequisite must have succeeded, or been skipped because this run did not need it.
// Without a leading always(), GitHub's implicit success() skips the job whenever any
// prerequisite is skipped, so the not-needed branch below could never let it run.
function assertWaitsFor(jobName, prerequisite) {
  const job = orchestratorJobs?.[jobName];
  const output = neededOutputs[prerequisite];
  assert.ok(orchestratorJobs.detect?.outputs?.[output], `detect does not publish ${output}`);
  assert.ok(job?.needs?.includes(prerequisite));
  assert.ok(
    job.if.trimStart().startsWith("always() &&"),
    `${jobName} does not start with always()`,
  );
  assert.ok(
    job.if.includes(
      `(needs.${prerequisite}.result == 'success' || (needs.${prerequisite}.result == 'skipped' && needs.detect.outputs.${output} == 'false'))`,
    ),
    `${prerequisite} is not gated on success or not-needed`,
  );
}

assertWaitsFor("deploy-databricks", "deploy-backend");

for (const prerequisite of ["deploy-backend", "deploy-frontend", "deploy-databricks"]) {
  assertWaitsFor("deploy-macro-sandbox", prerequisite);
}

// Images are built after the first approval, and nothing is applied or rolled out until every build
// and scan has passed. A job without always() gets that from GitHub's implicit success().
const buildJob = orchestratorJobs["build-artifacts"];
assert.equal(buildJob?.uses, "./.github/workflows/build-artifacts.yml");
assert.ok(buildJob.needs.includes("approval-gate"), "images are built before the approval");
for (const jobName of [
  "deploy-foundation",
  "deploy-infrastructure",
  "database-migrations",
  "deploy-backend",
  "deploy-frontend",
  "deploy-docs",
  "deploy-status",
  "deploy-databricks",
  "deploy-macro-sandbox",
  "deploy-calibration-sandbox",
]) {
  const job = orchestratorJobs[jobName];
  assert.ok(job?.needs?.includes("build-artifacts"), `${jobName} does not wait for the builds`);
  if (job.if?.includes("always()")) {
    assert.ok(
      job.if.includes("needs.build-artifacts.result == 'success'"),
      `${jobName} runs after a failed build`,
    );
  }
}

for (const [jobName, workflow] of [
  ["plan-foundation", "foundation-plan.yml"],
  ["deploy-foundation", "foundation-apply.yml"],
  ["plan-infrastructure", "tofu-plan.yml"],
  ["deploy-infrastructure", "tofu-apply.yml"],
]) {
  assert.equal(orchestratorJobs[jobName]?.uses, `./.github/workflows/${workflow}`);
}

// A job without always() is skipped whenever any job before it was skipped, including one that a
// job it needs ran past on purpose. So a job that needs an always() job uses always() itself.
for (const [jobName, job] of Object.entries(orchestratorJobs)) {
  const needsAlwaysJob = [job.needs ?? []]
    .flat()
    .some((name) => orchestratorJobs[name]?.if?.includes("always()"));
  if (needsAlwaysJob) {
    assert.ok(
      job.if?.includes("always()"),
      `${jobName} is skipped whenever a job before it was skipped`,
    );
  }
}

// The web rollout deploys the build a release kept, and the release builds web with the images.
const releaseBuild = load(
  await readFile(path.join(repoRoot, ".github/workflows/build-artifacts.yml"), "utf8"),
);
assert.equal(
  releaseBuild.jobs?.web?.steps?.some((step) => step.uses === "./.github/actions/opennext-build"),
  true,
  "the release does not build web",
);
assert.equal(buildJob.with?.web, "${{ needs.detect.outputs.frontend_needed == 'true' }}");
const webSteps = Object.values(
  load(await readFile(path.join(repoRoot, ".github/workflows/deploy-nextjs-opennext.yml"), "utf8"))
    .jobs,
).flatMap((job) => job.steps ?? []);
assert.ok(
  !webSteps.some((step) => step.uses === "./.github/actions/opennext-build"),
  "the web rollout builds web",
);
// The web build holds keys Next generates, and this public repository publishes its artifacts.
const webBuildAction = load(
  await readFile(path.join(repoRoot, ".github/actions/opennext-build/action.yml"), "utf8"),
);
assert.ok(
  ![
    ...Object.values(releaseBuild.jobs).flatMap((job) => job.steps ?? []),
    ...webSteps,
    ...(webBuildAction.runs?.steps ?? []),
  ].some((step) => step.uses?.startsWith("actions/upload-artifact")),
  "the web build is kept as a public workflow artifact",
);

// The image rollouts deploy what a release built and never build or push one themselves.
for (const file of [
  "deploy-backend.yml",
  "database-migrations.yml",
  "deploy-macro-sandbox.yml",
  "deploy-calibration-sandbox.yml",
]) {
  const workflow = load(await readFile(path.join(repoRoot, ".github/workflows", file), "utf8"));
  const steps = Object.values(workflow.jobs).flatMap((job) => job.steps ?? []);
  for (const step of steps) {
    assert.ok(!/docker (build|push)/.test(step.run ?? ""), `${file} builds or pushes an image`);
    assert.ok(
      !/docker-build-check|image-build-push/.test(step.uses ?? ""),
      `${file} builds or pushes an image`,
    );
  }
  assert.ok(
    steps.some(
      (step) => step.uses === "./.github/actions/ecr-image-lookup" && step.with?.require === "true",
    ),
    `${file} does not require an image a release built`,
  );
}

// The dev environment checks only the branch a run started from, while these workflows take a ref
// that can name any commit. The shared action resolves it from the run's own commit and refuses, in
// dev, a commit that is neither the one the run started from nor an earlier commit of it. Its output
// is a SHA, so a branch that moves after the check cannot swap in another commit.
async function probeResolveDeployCommit() {
  const action = load(
    await readFile(path.join(repoRoot, ".github/actions/resolve-deploy-commit/action.yml"), "utf8"),
  );
  const step = stepByName(action.runs.steps, "Resolve the commit");
  assert.equal(
    action.outputs?.ref?.value,
    `\${{ steps.${step.id}.outputs.ref }}`,
    "resolve-deploy-commit does not export the ref its tested step writes",
  );
  assert.ok(!step.run.includes("${{"), "resolve-deploy-commit interpolates into its script");
  assert.deepEqual(step.env, {
    TARGET_ENV: "${{ inputs.environment }}",
    REF: "${{ inputs.ref }}",
    GH_TOKEN: "${{ inputs.token }}",
  });

  const started = "a".repeat(40);
  const older = "b".repeat(40);
  const other = "c".repeat(40);
  const root = await mkdtemp(path.join(os.tmpdir(), "openjii-resolve-commit-"));
  try {
    const binDirectory = path.join(root, "bin");
    const ghLog = path.join(root, "gh.log");
    const outputFile = path.join(root, "output");
    await mkdir(binDirectory);
    await writeFile(
      path.join(binDirectory, "gh"),
      [
        "#!/usr/bin/env bash",
        'printf \'%s\\n\' "$*" >> "$FAKE_GH_LOG"',
        'case "$2" in',
        '  */commits/*) [[ "$FAKE_RESOLVED" == error ]] && exit 1; printf \'%s\\n\' "$FAKE_RESOLVED" ;;',
        '  */compare/*) [[ "$FAKE_STATUS" == error ]] && exit 1; printf \'%s\\n\' "$FAKE_STATUS" ;;',
        "  *) exit 1 ;;",
        "esac",
        "",
      ].join("\n"),
    );
    await chmod(path.join(binDirectory, "gh"), 0o755);

    for (const { environment, ref, resolved = "", status = "", out, calls } of [
      { environment: "dev", ref: "", out: started, calls: [] },
      { environment: "dev", ref: "main", resolved: started, out: started, calls: ["commits/main"] },
      {
        environment: "dev",
        ref: "main",
        resolved: older,
        status: "ahead",
        out: older,
        calls: ["commits/main", `compare/${older}...${started}`],
      },
      {
        environment: "dev",
        ref: older,
        resolved: older,
        status: "identical",
        out: older,
        calls: [`commits/${older}`, `compare/${older}...${started}`],
      },
      { environment: "dev", ref: "feature", resolved: other, status: "diverged" },
      { environment: "dev", ref: "feature", resolved: other, status: "behind" },
      { environment: "dev", ref: "feature", resolved: other, status: "error" },
      { environment: "dev", ref: "feature", resolved: "error" },
      {
        environment: "dev",
        ref: "test/x",
        resolved: older,
        status: "ahead",
        out: older,
        calls: ["commits/test/x", `compare/${older}...${started}`],
      },
      { environment: "dev", ref: "main#x", resolved: older, status: "ahead", calls: [] },
      { environment: "dev", ref: "main?x=1", resolved: older, status: "ahead", calls: [] },
      { environment: "dev", ref: "feature", resolved: "main", status: "ahead" },
      { environment: "prod", ref: "release/x", out: "release/x", calls: [] },
      { environment: "prod", ref: "", out: started, calls: [] },
    ]) {
      await writeFile(ghLog, "");
      await writeFile(outputFile, "");
      const result = runBash(step.run, {
        cwd: root,
        env: {
          FAKE_GH_LOG: ghLog,
          FAKE_RESOLVED: resolved,
          FAKE_STATUS: status,
          GITHUB_OUTPUT: outputFile,
          GITHUB_REPOSITORY: "owner/repo",
          GITHUB_SHA: started,
          GH_TOKEN: "token",
          PATH: `${binDirectory}:${process.env.PATH}`,
          REF: ref,
          TARGET_ENV: environment,
        },
      });
      const label = `resolve-deploy-commit: ${environment} ref '${ref}' resolved '${resolved}' compare '${status}'`;
      const written = outputMap(await readFile(outputFile, "utf8"));
      if (out === undefined) {
        assert.notEqual(result.status, 0, `${label} passed`);
        assert.equal(written.size, 0, `${label} wrote an output`);
        if (calls) {
          const made = (await readFile(ghLog, "utf8")).trim();
          assert.equal(made, "", `${label} asked GitHub`);
        }
        continue;
      }
      assert.equal(result.status, 0, `${label} was refused: ${result.stdout}${result.stderr}`);
      assert.equal(written.get("ref"), out, label);
      const made = (await readFile(ghLog, "utf8")).trim().split("\n").filter(Boolean);
      assert.equal(made.length, calls.length, `${label} made ${made.length} GitHub calls`);
      calls.forEach((call, index) =>
        assert.ok(made[index].includes(`repos/owner/repo/${call}`), `${label}: ${made[index]}`),
      );
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

await probeResolveDeployCommit();

// The requested commit enters the workspace only through the checkout after the shared action, and
// that checkout runs only when every step before it passed. A refused commit therefore runs none of
// its own code, before the refusal or in the steps that run after a failure.
for (const file of [
  "database-migrations.yml",
  "deploy-backend.yml",
  "deploy-calibration-sandbox.yml",
  "deploy-docs.yml",
  "deploy-macro-sandbox.yml",
  "deploy-nextjs-opennext.yml",
  "deploy-status.yml",
  "tofu-plan.yml",
]) {
  const workflow = load(await readFile(path.join(repoRoot, ".github/workflows", file), "utf8"));
  const jobs = Object.values(workflow.jobs).filter((job) =>
    (job.steps ?? []).some((step) => step.uses === "./.github/actions/resolve-deploy-commit"),
  );
  assert.equal(jobs.length, 1, `${file} does not resolve its commit through the shared action`);
  const steps = jobs[0].steps;
  const resolve = steps.find((step) => step.uses === "./.github/actions/resolve-deploy-commit");
  assert.equal(resolve.id, "commit", `${file}: the resolve step's id is not commit`);
  assert.deepEqual(
    resolve.with,
    {
      environment: "${{ inputs.environment }}",
      ref: "${{ inputs.ref }}",
      token: "${{ github.token }}",
    },
    `${file} passes the wrong inputs to resolve-deploy-commit`,
  );

  const checkouts = steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
  assert.equal(checkouts.length, 2, `${file} has ${checkouts.length} checkouts, not two`);
  const [own, requested] = checkouts;
  assert.ok(
    steps.indexOf(own) < steps.indexOf(resolve),
    `${file} resolves before its own checkout`,
  );
  assert.equal(own.with?.ref, undefined, `${file} checks out a ref before resolving it`);
  assert.ok(
    steps.indexOf(requested) > steps.indexOf(resolve),
    `${file} checks out the requested commit before resolving it`,
  );
  assert.equal(
    requested.with?.ref,
    "${{ steps.commit.outputs.ref }}",
    `${file} checks out something other than the resolved commit`,
  );

  for (const step of steps.slice(0, steps.indexOf(requested) + 1)) {
    const name = step.name ?? step.uses;
    assert.equal(
      step.if,
      undefined,
      `${file}: ${name} has a condition before the requested checkout`,
    );
    assert.equal(
      step["continue-on-error"],
      undefined,
      `${file}: ${name} may fail without stopping`,
    );
    if (step !== resolve) {
      assert.ok(
        !step.uses?.startsWith("./") && !step.uses?.startsWith("aws-actions/"),
        `${file} runs ${step.uses} before the requested commit is checked out`,
      );
    }
  }
  for (const step of steps) {
    if (step !== resolve) {
      assert.ok(
        !JSON.stringify(step).includes("inputs.ref"),
        `${file}: ${step.name ?? step.uses} reads the ref input around the shared action`,
      );
    }
  }
}

const prWorkflow = load(await readFile(prWorkflowPath, "utf8"));
const driftSteps = workflowSteps(prWorkflow, "docs_spec_drift");
const driftStep = stepByName(driftSteps, "Detect docs-relevant spec changes");
for (const requiredPath of [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "packages/api/",
  "apps/docs/package.json",
]) {
  assert.ok(driftStep.run.includes(requiredPath), `spec drift guard omits ${requiredPath}`);
}

// asyncapi.yaml has no generator, so the MQTT contract guard has to trigger on
// the pipeline sources it is checked against, not just on the spec itself.
const contractStep = stepByName(driftSteps, "Detect MQTT ingest contract changes");
for (const requiredPath of [
  "asyncapi.yaml",
  "apps/data/src/lib/openjii/openjii/centrum/schemas.py",
  "apps/data/src/pipelines/centrum/bronze/raw_data.py",
  "apps/docs/package.json",
]) {
  assert.ok(contractStep.run.includes(requiredPath), `MQTT contract guard omits ${requiredPath}`);
}
// A base it cannot diff against must fail the step, not record "unchanged".
assert.match(contractStep.run, /::error::/, "MQTT contract detection fails open");
const contractCheckStep = stepByName(driftSteps, "Check MQTT ingest contract");
assert.match(contractCheckStep.run, /pnpm --filter docs check-mqtt-contract/);
assert.equal(contractCheckStep.if, "steps.contract.outputs.changed == 'true'");
const setupStep = stepByName(driftSteps, "Setup Node.js and pnpm");
assert.match(
  setupStep.if,
  /steps\.contract\.outputs\.changed == 'true'/,
  "MQTT contract check would run without a Node.js setup",
);
assert.ok(
  driftSteps.indexOf(setupStep) < driftSteps.indexOf(contractCheckStep),
  "MQTT contract check would run before pnpm is installed",
);
// The docs build runs this script only when the docs package is affected, so every pull request
// also runs it in a job of its own, with no condition it could edit to skip it, and the required
// check waits for that job.
const guardSteps = workflowSteps(prWorkflow, "deploy_workflow_guard");
assert.ok(
  prWorkflow.jobs.deploy_workflow_guard.if === undefined &&
    guardSteps.every((step) => step.if === undefined),
  "the deploy workflow guard can be skipped",
);
assert.match(
  stepByName(guardSteps, "Check the deploy workflows").run,
  /pnpm --filter docs check-deploy-workflow/,
);
assert.ok(
  prWorkflow.jobs.build_lint_test?.needs?.includes("deploy_workflow_guard"),
  "the required check does not wait for the deploy workflow guard",
);

const docsPackage = JSON.parse(await readFile(docsPackagePath, "utf8"));
assert.equal(
  docsPackage.scripts?.["check-mqtt-contract"],
  "node scripts/check-mqtt-contract.mjs",
  "docs package no longer exposes the MQTT contract checker used by CI",
);

const runbook = await readFile(path.join(appRoot, "ROLLBACK.md"), "utf8");
for (const requiredCommand of [
  "gh run download",
  "aws s3 sync",
  "--delete",
  "diff -qr",
  "aws cloudfront wait invalidation-completed",
  "validate:deployment",
]) {
  assert.ok(runbook.includes(requiredCommand), `rollback runbook omits ${requiredCommand}`);
}
const shellBlocks = [...runbook.matchAll(/```sh\n([\s\S]*?)```/g)].map((match) => match[1]);
assert.ok(shellBlocks.length > 0, "rollback runbook contains no shell blocks");
for (const [index, shellBlock] of shellBlocks.entries()) {
  const syntax = spawnSync("bash", ["-n", "-c", shellBlock], { encoding: "utf8" });
  assert.equal(syntax.status, 0, `rollback shell block ${index + 1}: ${syntax.stderr}`);
}

console.log(
  "Deployment workflow checks passed: macro rollout order, builds before changes, rollback safety, dev commit checks, cache classes, drift inputs, and rollback runbook are valid.",
);
