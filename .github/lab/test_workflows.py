"""Offline release and operations tests. All cloud boundaries are replaced."""

import json
import os
import unittest
from unittest.mock import Mock, call, patch

import cutover
import deploy
import privacy_task
import restore
import runner
import security

verify_health = deploy.verify
read_import = deploy.import_evidence
image_version = deploy.image_version


class LabTests(unittest.TestCase):
    def setUp(self):
        env = patch.dict(
            os.environ, RELEASE_SHA="a" * 40, GITHUB_RUN_ID="10", GITHUB_RUN_ATTEMPT="1"
        )
        env.start()
        self.addCleanup(env.stop)
        self.lab = Mock(target="dev", stage="live", path="/lab/dev")
        self.lab.config = {
            "active": True,
            "imported": True,
            "telemetry": False,
            "service": "lab-dev",
        }
        self.lab.service.return_value = {
            "desiredCount": 1,
            "taskDefinition": "old",
            "deployments": [{}],
        }
        self.lab.render.side_effect = lambda key, image: key
        self.lab.image.return_value = "pinned"
        for name in ("update", "verify", "save", "image_version", "import_evidence"):
            mock = patch.object(deploy, name)
            setattr(self, name, mock.start())
            self.addCleanup(mock.stop)
        self.no_cloud = patch(
            "runner.subprocess.run",
            side_effect=AssertionError("unexpected external call"),
        )
        self.no_cloud.start()
        self.addCleanup(self.no_cloud.stop)

    def test_ecr_digest_matches_task_image_for_both_repositories(self):
        lab = object.__new__(runner.Lab)
        lab.registry = "registry"
        lab.repo = "jii-instrument-tracking-dev"
        digest = "sha256:" + "a" * 64
        response = {"images": [{"imageId": {"imageDigest": digest}}]}
        with patch("runner.aws", return_value=response):
            for platform, repo in (
                (False, lab.repo),
                (True, "db-migration-runner-ecr"),
            ):
                image = lab.image(os.environ["RELEASE_SHA"], platform=platform)
                self.assertEqual(image, f"registry/{repo}@{digest}")

    def test_stage_changes_are_ordered_and_rollback_invalidates_the_import(self):
        current = {"stage": "handoff", "importVersion": 2, "rollback": False}
        stale = {"lab_stage": "imported", "lab_import_version": 2}
        with self.assertRaises(ValueError):
            cutover.transition(current, stale)
        cutover.transition(current, {**stale, "lab_rollback": True})
        reversed_import = {**current, "stage": "imported", "rollback": True}
        for target in ("imported", "handoff", "live", "prepare", "off"):
            with self.assertRaises(ValueError):
                cutover.transition(reversed_import, {**stale, "lab_stage": target})
        cutover.transition(reversed_import, {**stale, "lab_import_version": 3})
        cutover.transition(current, {**stale, "lab_stage": "live"})

    def test_recheck_refuses_changed_or_expired_import_after_plan_approval(self):
        desired = {"lab_stage": "live", "lab_import_version": 2}
        current = {"stage": "handoff", "importVersion": 2, "rollback": False}
        with (
            patch("cutover.applied", return_value=current),
            patch("cutover.aws"),
            patch("cutover.import_evidence") as read,
        ):
            read.return_value = {"verified": True, "importVersion": 2}
            cutover.recheck(desired)
            read.return_value = {"verified": True, "importVersion": 3}
            with self.assertRaises(ValueError):
                cutover.recheck(desired)
            read.side_effect = ValueError("expired")
            with self.assertRaises(ValueError):
                cutover.recheck(desired)
            current["stage"] = "live"
            cutover.recheck(desired)
            cutover.recheck({**desired, "lab_stage": "handoff", "lab_rollback": True})

    def test_routine_plan_never_restores_delegation_or_changes_lab(self):
        with (
            patch(
                "cutover.applied", return_value={"stage": "handoff", "importVersion": 2}
            ),
            patch(
                "cutover.Path.read_text",
                return_value='{"lab_stage":"imported","lab_import_version":2}',
            ),
        ):
            options = cutover.plan_scope(False)
            for address in (
                "module.lab",
                "module.lab_subdomain_delegation",
                "data.aws_route53_records.lab_parent",
            ):
                self.assertIn("-exclude=" + address, options)
            with self.assertRaises(ValueError):
                cutover.plan_scope(True)
        with patch("cutover.applied", side_effect=ValueError()):
            self.assertIn("-exclude=module.lab", cutover.plan_scope(False))

    def test_stage_mismatch_stops_lab_before_any_image_or_task(self):
        with (
            patch.dict(os.environ, LAB_TARGET="prod", AWS_REGION="eu-central-1"),
            patch("runner.Path.read_text", return_value='{"lab_stage":"imported"}'),
            patch("runner.parameter", return_value={"stage": "handoff"}),
            self.assertRaises(ValueError),
        ):
            runner.Lab()

    def test_dev_never_runs_disabled_sync(self):
        deploy.deploy(self.lab)
        self.assertEqual(
            self.lab.run.call_args_list,
            [
                call("provision", "provision"),
                call("migrate", "migrate"),
                call("bootstrap", "bootstrap"),
            ],
        )
        self.update.assert_called_once_with(self.lab, "web", 1)
        self.verify.assert_called_once()

    def test_prepare_stays_stopped(self):
        self.lab.stage = "prepare"
        self.lab.service.return_value["desiredCount"] = 0
        deploy.deploy(self.lab)
        self.assertEqual(
            self.lab.run.call_args_list,
            [
                call("provision", "provision"),
                call("migrate", "migrate"),
                call("provision", "provision"),
            ],
        )
        self.update.assert_not_called()
        self.verify.assert_not_called()

    def test_failed_migration_blocks_rollout(self):
        self.lab.run.side_effect = [None, RuntimeError()]
        with self.assertRaises(RuntimeError):
            deploy.deploy(self.lab)
        self.update.assert_not_called()

    def test_failed_readiness_rolls_back(self):
        self.verify.side_effect = ValueError()
        with self.assertRaises(ValueError):
            deploy.deploy(self.lab)
        self.assertEqual(
            self.update.call_args_list,
            [call(self.lab, "web", 1), call(self.lab, "old", 1)],
        )
        self.save.assert_not_called()

    def test_first_prod_rollout_needs_bound_import(self):
        self.lab.target = "prod"
        self.lab.stage = "imported"
        self.lab.config["active"] = False
        self.lab.config["importVersion"] = 4
        self.lab.service.return_value["desiredCount"] = 0
        evidence = {
            "verified": True,
            "image": "stale",
            "importVersion": 4,
            "sha": os.environ["RELEASE_SHA"],
        }
        self.import_evidence.return_value = evidence
        with self.assertRaises(ValueError):
            deploy.deploy(self.lab)
        self.lab.run.assert_not_called()
        evidence["image"] = "pinned"
        deploy.deploy(self.lab)
        self.assertEqual(self.save.call_args.args[1]["stage"], "imported")
        self.verify.assert_not_called()
        self.assertEqual(self.lab.run.call_args.args[2][:2], ["node", "-e"])

    def test_live_restart_requires_the_last_released_revision(self):
        self.lab.target = "prod"
        self.lab.service.return_value["desiredCount"] = 0
        with patch(
            "deploy.parameter", return_value={"stage": "live", "web": "other"}
        ) as receipt:
            with self.assertRaises(ValueError):
                deploy.deploy(self.lab)
            self.lab.run.assert_not_called()
            receipt.return_value["web"] = "old"
            deploy.deploy(self.lab)
        self.update.assert_called_once_with(self.lab, "web", 1)
        self.import_evidence.assert_not_called()

    def test_running_import_rechecks_the_current_version(self):
        self.lab.target = "prod"
        self.lab.stage = "imported"
        self.lab.config["active"] = False
        self.lab.config["importVersion"] = 5
        marker = {
            "verified": True,
            "image": "pinned",
            "sha": os.environ["RELEASE_SHA"],
            "importVersion": 5,
        }
        self.import_evidence.return_value = {**marker, "verified": False}
        with self.assertRaises(ValueError):
            deploy.deploy(self.lab)
        self.lab.run.assert_not_called()
        self.import_evidence.return_value = {**marker, "importVersion": 4}
        with self.assertRaises(ValueError):
            deploy.deploy(self.lab)
        self.lab.run.assert_not_called()
        self.import_evidence.side_effect = [marker, {**marker, "importVersion": 6}]
        with self.assertRaises(ValueError):
            deploy.deploy(self.lab)
        self.save.assert_not_called()
        self.import_evidence.side_effect = None
        self.import_evidence.return_value = marker
        deploy.deploy(self.lab)
        self.assertEqual(self.save.call_args.args[1]["importVersion"], 5)

    def test_import_metadata_must_match_the_value_and_designated_role(self):
        self.lab.registry = "123456789012.dkr.ecr.eu-central-1.amazonaws.com"
        self.lab.path = "/lab/prod"
        role = "arn:aws:iam::123456789012:role/path/mock"
        session = "arn:aws:sts::123456789012:assumed-role/mock/session"
        value = {
            "Name": "/lab/prod/import",
            "Type": "SecureString",
            "Version": 1,
            "LastModifiedDate": 1,
            "Value": '{"verified":true,"expires":"2099-01-01T00:00:00Z"}',
        }

        def read(**changes):
            metadata = {**value, "LastModifiedUser": session, **changes}
            with patch(
                "deploy.aws",
                side_effect=[{"Parameter": value}, {"Parameters": [metadata]}],
            ):
                return read_import(self.lab)

        with patch.dict(os.environ, LAB_IMPORT_WRITER_ROLE_ARN=role):
            self.assertTrue(read()["verified"])
            self.assertEqual(read()["importVersion"], 1)
            self.assertTrue(read(LastModifiedUser=role)["verified"])
            for expires in ("2000-01-01T00:00:00Z", "2099-01-01T00:00:00", "", None):
                with (
                    patch.dict(
                        value, Value=json.dumps({"verified": True, "expires": expires})
                    ),
                    self.assertRaises(ValueError),
                ):
                    read()
            for changes in (
                {"Version": 2},
                {"LastModifiedDate": 2},
                {
                    "LastModifiedUser": session.replace(
                        "mock", "GithubActionsDeployAccess"
                    )
                },
                {"LastModifiedUser": session.replace("mock", "mock-extra")},
                {"LastModifiedUser": session.replace("123456789012", "000000000000")},
                {"LastModifiedUser": ""},
            ):
                with self.assertRaises(ValueError):
                    read(**changes)
        with (
            patch.dict(os.environ, LAB_IMPORT_WRITER_ROLE_ARN=""),
            self.assertRaises(ValueError),
        ):
            read()

    def test_image_identity_matches_stable_lab_tags_or_the_pinned_commit(self):
        sha = os.environ["RELEASE_SHA"]
        with (
            patch("deploy.subprocess.run"),
            patch("deploy.subprocess.check_output") as inspect,
        ):
            labels = {"org.opencontainers.image.revision": sha}
            for version in (
                "lab-v1.2.3",
                f"commit-{sha[:12]}",
                "web-v1.2.3",
                "v1.2.3",
                "lab-v1.2.3-beta",
            ):
                labels["org.opencontainers.image.version"] = version
                inspect.return_value = json.dumps(labels)
                if version.startswith("commit-") or version == "lab-v1.2.3":
                    self.assertEqual(image_version("image", sha), version)
                else:
                    with self.assertRaises(ValueError):
                        image_version("image", sha)

    def test_health_must_match_both_identifiers(self):
        with patch("deploy.http.client.HTTPSConnection") as conn:
            response = conn.return_value.getresponse.return_value
            response.status = 200
            for key, wrong in (
                ("revision", "other"),
                ("version", "other"),
                ("db", False),
                ("ok", False),
            ):
                data = {
                    "ok": True,
                    "db": True,
                    "version": "v",
                    "revision": "sha",
                    key: wrong,
                }
                response.read.return_value = json.dumps(data)
                with self.assertRaises(ValueError):
                    verify_health("https://lab.dev.openjii.org", "v", "sha")

    def test_task_exit_must_succeed(self):
        lab = object.__new__(runner.Lab)
        lab.cluster = "lab"
        lab.config = {"sg": "group", "subnets": ["private"]}
        task = {
            "taskArn": "task",
            "startedBy": "lab-10-1",
            "taskDefinitionArn": "arn",
            "lastStatus": "STOPPED",
            "containers": [{"name": "privacy", "exitCode": 1}],
        }
        with (
            patch("runner.aws", return_value={"tasks": [task]}),
            patch("runner.time.sleep"),
            self.assertRaises(ValueError),
        ):
            lab.run("arn", "privacy")

    def test_only_the_claimed_run_can_use_the_human_approved_preview(self):
        path = "/lab/prod/privacy/request"
        item = {
            "Name": f"{path}/claimed",
            "Type": "SecureString",
            "Value": json.dumps({"run": "10", "preview": {"run": "9"}}),
        }
        with (
            patch("privacy_task.aws", return_value={"Parameters": [item]}) as read,
            patch("privacy_task.save") as save,
        ):
            self.assertEqual(privacy_task.approved_preview(path, "10"), {"run": "9"})
            with self.assertRaises(ValueError):
                privacy_task.approved_preview(path, "11")
            with (
                patch.dict(os.environ, GITHUB_RUN_ATTEMPT="2"),
                self.assertRaises(ValueError),
            ):
                privacy_task.approved_preview(path, "10")
            read.assert_called_with(
                "ssm", "get-parameters", Names=[item["Name"]], WithDecryption=True
            )
            save.assert_not_called()

    def test_missing_claim_times_out_without_execution(self):
        with (
            patch(
                "privacy_task.aws",
                return_value={"Parameters": [], "InvalidParameters": ["p/claimed"]},
            ),
            patch("privacy_task.time.sleep"),
            self.assertRaises(TimeoutError),
        ):
            privacy_task.approved_preview("p", "10")

    def test_expired_reused_or_changed_preview(self):
        binding = {
            "request": {"operation": "erase"},
            "actor": "reviewer",
            "release": "image",
        }
        evidence = {
            "binding": binding,
            "completed": 100,
            "execute": False,
            "result": {},
            "run": "10",
        }
        self.assertEqual(privacy_task.bind_preview(evidence, binding, "11", 101), {})
        for params in ((binding, "10", 101), (binding, "11", 86500), ({}, "11", 101)):
            with self.assertRaises(ValueError):
                privacy_task.bind_preview(evidence, *params)

    def test_private_request_and_projection(self):
        request = {
            "operation": "erase",
            "caseId": "00000000-0000-0000-0000-000000000000",
            "operatorId": "op",
        }
        privacy_task.validate_request(request)
        with self.assertRaises(ValueError):
            privacy_task.validate_request({**request, "command": ["arbitrary"]})
        counts = dict.fromkeys(privacy_task.COUNT_FIELDS, 0)
        data = {
            "caseId": request["caseId"],
            "execute": False,
            "tombstone": "erased:" + request["caseId"],
            **counts,
        }
        selected = {**request, "execute": False}
        self.assertEqual(
            privacy_task.result_projection([{"message": json.dumps(data)}], selected),
            {"counts": counts},
        )
        with self.assertRaises(ValueError):
            privacy_task.result_projection(
                [{"message": json.dumps({**data, "extra": True})}], selected
            )

    def test_restore_refuses_live_or_public(self):
        with self.assertRaises(ValueError):
            restore.isolated_cluster(
                "1-2", {"DBInstanceIdentifier": "live"}, {}, "production"
            )
        name = "jii-instrument-tracking-drill-1-2"
        instance = {
            "DBInstanceIdentifier": name,
            "DBClusterIdentifier": name,
            "PubliclyAccessible": True,
        }
        cluster = {"DBClusterIdentifier": name, "Engine": "aurora-postgresql"}
        with self.assertRaises(ValueError):
            restore.isolated_cluster("1-2", instance, cluster, "production")

    def test_security_refuses_running_image_drift(self):
        self.lab.current.return_value = {"image": "repo@expected", "web": "web"}
        with (
            patch(
                "security.aws",
                side_effect=[
                    {"taskArns": ["a"]},
                    {
                        "tasks": [
                            {
                                "taskDefinitionArn": "web",
                                "containers": [{"imageDigest": "wrong"}],
                            }
                        ]
                    },
                ],
            ),
            self.assertRaises(ValueError),
        ):
            security.security(self.lab)
