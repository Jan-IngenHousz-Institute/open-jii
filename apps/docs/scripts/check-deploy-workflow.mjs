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
const archiveStep = stepByName(deploySteps, "Archive Current Site (Rollback Artifact)");
const artifactStep = stepByName(deploySteps, "Upload Rollback Artifact");
const uploadStep = stepByName(deploySteps, "Upload Documentation to S3");
const summaryStep = stepByName(deploySteps, "Deployment Summary");
assert.ok(deploySteps.indexOf(archiveStep) < deploySteps.indexOf(uploadStep));
assert.equal(artifactStep.with?.["if-no-files-found"], "error");
assert.match(summaryStep.run, /steps\.rollback-archive\.outputs\.artifact_name/);

await probeArchiveScript(renderRunScript(archiveStep.run));
await probeUploadScript(renderRunScript(uploadStep.run));

const orchestratorWorkflow = load(await readFile(orchestratorWorkflowPath, "utf8"));
const orchestratorJobs = orchestratorWorkflow.jobs;
const neededOutputs = {
  "database-migrations": "migrations_needed",
  "deploy-infrastructure": "infrastructure_needed",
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
for (const prerequisite of ["deploy-infrastructure", "database-migrations", "deploy-backend"]) {
  assertWaitsFor("deploy-lab", prerequisite);
}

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
  "deploy-lab",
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
const labDeploy = orchestratorJobs["deploy-lab"];
for (const [file, job] of [
  ["deploy-lab", "deploy"],
  ["lab-privacy", "run"],
  ["lab-restore", "run"],
  ["lab-security", "check"],
]) {
  const workflow = load(
    await readFile(path.join(repoRoot, ".github/workflows", `${file}.yml`), "utf8"),
  );
  const concurrency = workflow.jobs[job].concurrency;
  assert.match(concurrency.group, /^lab-\$\{\{ inputs\.environment/);
  assert.equal(concurrency["cancel-in-progress"], false);
  assert.equal(concurrency.queue, "max", `${file} must preserve pending Lab operations`);
}
assert.equal(labDeploy.uses, "./.github/workflows/deploy-lab.yml");
assert.equal(labDeploy.with.ref, "${{ needs.detect.outputs.deploy_sha }}");
assert.ok(labDeploy.if.includes("needs.approval-gate.result == 'success'"));
assert.ok(labDeploy.if.includes("needs.detect.outputs.lab_needed == 'true'"));
assert.ok(orchestratorJobs["approval-gate"].if.includes("needs.detect.outputs.lab_needed"));
assert.ok(labDeploy.if.includes("needs.build-artifacts.outputs.lab_built == 'true'"));
assert.equal(
  orchestratorJobs["deploy-infrastructure"].with.lab_change,
  orchestratorJobs["plan-infrastructure"].with.lab_change,
);
const labNeeded = orchestratorJobs.detect.outputs.lab_needed;
assert.match(labNeeded, /steps.pin.outputs.lab_stage != 'off' &&/);
assert.match(labNeeded, /steps.pin.outputs.lab_stage != 'handoff' &&/);
assert.match(labNeeded, /steps.pin.outputs.lab_stage == 'live' && \(inputs.deploy_all/);
assert.equal(labDeploy.with.automatic, "${{ inputs.deploy_app == '' }}");
assert.equal(buildJob.with.automatic_lab, labDeploy.with.automatic);
assert.equal(
  releaseBuild.jobs.image["continue-on-error"],
  "${{ matrix.name == 'lab' && inputs.automatic_lab }}",
);
assert.equal(
  orchestratorJobs["plan-infrastructure"].with.lab_change,
  "${{ inputs.deploy_app == 'lab' || inputs.deploy_app == 'none' }}",
);
assert.match(labNeeded, /affected_apps\), 'lab'/);
assert.equal(buildJob.with.lab, "${{ needs.detect.outputs.lab_needed == 'true' }}");
assert.ok(buildJob.with.migrations.includes("needs.detect.outputs.lab_needed == 'true'"));

const labRoot = path.join(repoRoot, "apps/lab");
const labDockerfile = await readFile(path.join(labRoot, "Dockerfile"), "utf8");
const labJobs = /^RUN node scripts\/build-cli\.mjs (.+)$/m.exec(labDockerfile)?.[1].split(" ");
for (const job of [
  "migrate",
  "bootstrap",
  "sync",
  "notifications",
  "privacy",
  "restore-acceptance",
]) {
  assert.ok(labJobs?.includes(job), `Lab image does not package ${job}`);
  await readFile(path.join(labRoot, "scripts", `${job}.ts`));
}
const { verifyConditions } = await import("../../lab/scripts/release-baseline.mjs");
const baseline = (...tags) =>
  verifyConditions({}, { branch: { tags: tags.map((gitTag) => ({ gitTag })) } });
assert.throws(() => baseline(), /lab-v1.38.0/);
assert.throws(
  () => baseline("lab-v1.37.99", "lab-v1.38.0-rc.1", "lab-v0.99.0", "web-v2.0.0"),
  /refused/,
);
for (const tag of ["lab-v1.38.0", "lab-v1.39.0", "lab-v2.0.0"]) baseline(tag);
const labRelease = await readFile(path.join(labRoot, ".releaserc.js"), "utf8");
assert.ok(labRelease.includes("{ verifyConditions }"));
assert.ok(labRelease.includes('tagFormat: "lab-v${version}"'));
const stampLab = stepByName(workflowSteps(releaseBuild, "image"), "Stamp the pinned Lab commit");
const productionChecks = load(
  await readFile(path.join(repoRoot, ".github/workflows/production-checks.yml"), "utf8"),
);
assert.ok(
  workflowSteps(productionChecks, "lab").some(
    (step) => step.with?.dockerfile === "apps/lab/Dockerfile",
  ),
);

const selectImages = stepByName(
  workflowSteps(releaseBuild, "select"),
  "Select the images to build",
);
for (const target of ["dev", "prod"]) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "openjii-lab-build-"));
  try {
    const output = path.join(temp, "out");
    const result = runBash(selectImages.run, {
      cwd: temp,
      env: {
        TARGET_ENV: target,
        LAB: "true",
        MIGRATIONS: "true",
        BACKEND: "false",
        MACRO_LANGUAGES: "[]",
        CALIBRATION: "false",
        GITHUB_OUTPUT: output,
      },
    });
    assert.equal(result.status, 0, result.stderr);
    const images = JSON.parse(outputMap(await readFile(output, "utf8")).get("images"));
    assert.deepEqual(
      images.map((image) => image.repository),
      [`jii-instrument-tracking-${target}`, "db-migration-runner-ecr"],
    );
    assert.equal(images[0].dockerfile, "apps/lab/Dockerfile");
    assert.equal(images[0].context, ".");
    for (const file of [
      "apps/lab/scripts/build-version.mjs",
      `infrastructure/env/${target}/seeds-gate.json`,
    ]) {
      await mkdir(path.dirname(path.join(temp, file)), { recursive: true });
      await writeFile(path.join(temp, file), await readFile(path.join(repoRoot, file)));
    }
    const sha = "a".repeat(40);
    await writeFile(
      path.join(temp, "git"),
      [
        "#!/usr/bin/env bash",
        'if [[ "$*" == "rev-parse HEAD" ]]; then echo "$SHA"; exit; fi',
        '[[ "$*" == "tag --points-at HEAD --sort=-version:refname" ]] || exit 1',
        "echo web-v9.0.0; echo v9.9.9; echo lab-v1.2.3-beta",
        'if [[ "$STAGE" == prod ]]; then echo lab-v1.2.3; fi',
      ].join("\n"),
      { mode: 0o700 },
    );
    const stamp = runBash(stampLab.run, {
      cwd: temp,
      env: {
        PATH: `${temp}:${process.env.PATH}`,
        STAGE: target,
        SHA: sha,
        GITHUB_OUTPUT: output,
        BUILD_VERSION: "",
        BUILD_REVISION: "",
      },
    });
    assert.equal(stamp.status, 0, stamp.stderr);
    const args = await readFile(output, "utf8");
    assert.ok(args.includes(`BUILD_REVISION=${sha}\n`));
    const version = target === "prod" ? "lab-v1.2.3" : `commit-${sha.slice(0, 12)}`;
    assert.ok(args.includes(`BUILD_VERSION=${version}\n`));
  } finally {
    await rm(temp, { force: true, recursive: true });
  }
}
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
  "deploy-lab.yml",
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

const hosting = stepByName(guardSteps, "Verify Lab hosting without credentials").run;
for (const required of [
  ".github/lab/",
  "infrastructure/modules/{lab,alb,ecs,iam-oidc}/",
  "src/testing/infra-contracts/",
  "tests/canonical.test.mjs",
  "infrastructure/modules/{analytics-edge,opennext,posthog}/",
  "infrastructure/env/{dev,prod,dr}/",
  "packages/analytics/ pnpm-lock.yaml",
  "node --test infrastructure/modules/analytics-edge/tests/viewer.test.mjs",
  "infrastructure/modules/{lab,iam-oidc,analytics-edge,opennext/opennext-cloudfront,posthog}",
  "unittest discover -s .github/lab",
  "modules/posthog/tests/roots.sh",
  "modules/lab/tests/roots.sh",
  "tests/provision.sh\n",
  "tests/provision.sh contracts",
]) {
  assert.ok(hosting.includes(required), `Missing hosting guard for ${required.trim()}`);
}

const sharedInputs = stepByName(
  workflowSteps(prWorkflow, "detect"),
  "Detect Changes to Shared Test Inputs",
);
for (const input of ["oxlint.config.mts", "tooling/oxlint/**", ".oxfmtrc.json"]) {
  assert.ok(
    sharedInputs.run.replaceAll("'", "").includes(`--global-deps=${input}`),
    `missing shared input: ${input}`,
  );
}
assert.ok(prWorkflow.jobs.build_lint_test.needs.includes("format_check"));
const gate = stepByName(workflowSteps(prWorkflow, "build_lint_test"), "Require Every Check");
assert.equal(gate.env.FORMAT, "${{ needs.format_check.result }}");
for (const FORMAT of ["success", "failure", "skipped"]) {
  const result = runBash(gate.run, {
    cwd: repoRoot,
    env: {
      DETECT: "success",
      CHECKS: "skipped",
      FORMAT,
      LAMBDA_BUNDLES: "success",
      DEPLOY_WORKFLOW_GUARD: "success",
    },
  });
  assert.equal(
    result.status,
    FORMAT === "success" ? 0 : 1,
    `format_check=${FORMAT}: ${result.stdout}`,
  );
}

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
  "Deployment workflow checks passed: macro rollout order, builds before changes, rollback safety, cache classes, drift inputs, and rollback runbook are valid.",
);
