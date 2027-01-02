from __future__ import annotations

from dataclasses import replace
import io
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

from deployment.production_deploy import (
    DeploymentOptions,
    ProductionDeployError,
    _infra_change_requested,
    _apply_infrastructure,
    _allow_initial_backend_current_verify_failure,
    _run_health,
    _restart_changed_systemd_units,
    _safe_extract_archive,
    _install_backend_dependencies,
    _validate_infrastructure,
    deploy,
)
from deployment.migration_runner import MigrationRunResult
from deployment.migration_state import MigrationPlan
from deployment.production_rollback import (
    ProductionRollbackError,
    _systemctl,
    _sync_music_api_service_to_current_backend,
    _sync_tusd_service_to_current_backend,
    rollback_component,
)
from deployment.release_builder import ReleaseAssembly, assemble_frontend_release, atomic_component_link
from deployment.release_metadata import deployment_transaction, write_transaction


class ProductionDeployTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        source_map = Path(__file__).resolve().parents[1] / "release-impact.yml"
        (self.root / "release-impact.yml").write_text(source_map.read_text(encoding="utf-8"), encoding="utf-8")
        (self.root / "backend").mkdir()
        (self.root / "backend/schemas.py").write_text("schema = 1\n", encoding="utf-8")
        self.dist = self.root / "build-dist"
        self.dist.mkdir()
        (self.dist / "index.html").write_text("<main>new</main>\n", encoding="utf-8")

    def tearDown(self):
        self.temp.cleanup()

    def options(self, deployment_id: str, changed: tuple[str, ...]) -> DeploymentOptions:
        return DeploymentOptions(
            root=self.root,
            commit="abcdef1234567890",
            deployment_id=deployment_id,
            trigger="test",
            changed_paths=changed,
            frontend_dist=self.dist,
            frontend_package_lock_sha256="1" * 64,
            frontend_api_schema_sha256="2" * 64,
            build_budget={"passed": True, "source": "test"},
            skip_health=True,
        )

    def _executable(self, path: Path, source: str) -> None:
        path.write_text(source, encoding="utf-8")
        path.chmod(0o755)

    def test_frontend_only_does_not_load_database_environment_or_backend(self):
        transaction = deploy(self.options("frontend-only", ("frontend/src/App.jsx",)))

        self.assertEqual(transaction["status"], "succeeded")
        self.assertTrue((self.root / "frontend-current").is_symlink())
        self.assertFalse((self.root / "backend-current").exists())
        self.assertEqual(transaction["database"]["status"], "not_evaluated")
        transaction_path = self.root / "releases/deployment-history/frontend-only.json"
        self.assertEqual(stat.S_IMODE(transaction_path.stat().st_mode), 0o444)
        self.assertEqual(json.loads(transaction_path.read_text(encoding="utf-8"))["status"], "succeeded")

    def test_public_verification_accepts_matching_release_and_database_health(self):
        options = replace(
            self.options("verified", ("frontend/src/App.jsx",)),
            public_site_url="https://elysium.example",
        )
        with patch(
            "deployment.production_deploy.urlopen",
            side_effect=[
                io.BytesIO(b'{"status":"ok","database":"connected"}'),
                io.BytesIO((self.dist / "index.html").read_bytes()),
            ],
        ):
            transaction = deploy(options)

        self.assertEqual(transaction["status"], "succeeded")
        self.assertTrue(any(check["name"] == "public_release" for check in transaction["health_checks"]))

    def test_public_verification_rolls_back_when_served_html_is_stale(self):
        previous = deploy(self.options("previous", ("frontend/src/App.jsx",)))
        old_target = (self.root / "frontend-current").resolve()
        (self.dist / "index.html").write_text("<main>updated</main>", encoding="utf-8")
        options = replace(
            self.options("stale", ("frontend/src/App.jsx",)),
            public_site_url="https://elysium.example",
            commit="fedcba0987654321",
        )

        with patch(
            "deployment.production_deploy.urlopen",
            side_effect=[
                body
                for _ in range(3)
                for body in (
                    io.BytesIO(b'{"status":"ok","database":"connected"}'),
                    io.BytesIO(b"<main>new</main>\n"),
                )
            ],
        ), patch("deployment.production_deploy.time.sleep"):
            with self.assertRaisesRegex(ProductionDeployError, "public homepage"):
                deploy(options)

        self.assertEqual(previous["status"], "succeeded")
        self.assertEqual((self.root / "frontend-current").resolve(), old_target)

    def test_health_check_retries_during_service_startup(self):
        class ReadyResponse:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc_value, traceback):
                return False

            def read(self, _limit):
                return b'{"status":"ok"}'

        with patch(
            "deployment.production_deploy.urlopen",
            side_effect=[OSError("connection refused"), ReadyResponse()],
        ) as health:
            passed, detail = _run_health("http://127.0.0.1:8000/api/health", attempts=2, delay=0)

        self.assertTrue(passed)
        self.assertEqual(detail, '{"status":"ok"}')
        self.assertEqual(health.call_count, 2)

    def test_rollback_systemctl_splits_disable_now_into_argv(self):
        with patch("deployment.production_rollback.subprocess.run") as run:
            _systemctl("disable --now", "elysiumm-tusd.service")

        run.assert_called_once_with(
            ["systemctl", "disable", "--now", "elysiumm-tusd.service"],
            check=True,
        )

    def test_git_archive_component_root_directory_is_safe(self):
        archive_buffer = io.BytesIO()
        with tarfile.open(fileobj=archive_buffer, mode="w:") as archive:
            root = tarfile.TarInfo("backend")
            root.type = tarfile.DIRTYPE
            archive.addfile(root)
            payload = b"app = True\n"
            source = tarfile.TarInfo("backend/main.py")
            source.size = len(payload)
            archive.addfile(source, io.BytesIO(payload))

        destination = self.root / "materialized-backend"
        _safe_extract_archive(archive_buffer.getvalue(), destination, "backend")

        self.assertEqual((destination / "main.py").read_bytes(), b"app = True\n")

    def test_frontend_deploy_accepts_an_external_versioned_impact_map(self):
        with tempfile.TemporaryDirectory() as directory:
            external_map = Path(directory) / "release-impact.yml"
            external_map.write_text(
                (self.root / "release-impact.yml").read_text(encoding="utf-8"),
                encoding="utf-8",
            )
            (self.root / "release-impact.yml").unlink()
            options = DeploymentOptions(
                **{
                    **self.options("frontend-external-impact-map", ("frontend/src/App.jsx",)).__dict__,
                    "impact_map": external_map,
                }
            )

            transaction = deploy(options)

        self.assertEqual(transaction["status"], "succeeded")
        self.assertEqual(transaction["impact"]["impact_map"], str(external_map.resolve()))

    def test_frontend_deploy_rejects_missing_budget_report(self):
        options = DeploymentOptions(
            **{
                **self.options("frontend-budget-required", ("frontend/src/App.jsx",)).__dict__,
                "build_budget": None,
            }
        )
        with self.assertRaises(ProductionDeployError):
            deploy(options)

        transaction = json.loads(
            (self.root / "releases/deployment-history/frontend-budget-required.json").read_text(encoding="utf-8")
        )
        self.assertEqual(transaction["status"], "failed")
        self.assertFalse((self.root / "frontend-current").exists())

    def test_backend_failure_from_missing_production_environment_keeps_current_unchanged(self):
        with self.assertRaises(ProductionDeployError):
            deploy(self.options("backend-fails-closed", ("backend/main.py",)))

        self.assertFalse((self.root / "backend-current").exists())
        transaction = json.loads(
            (self.root / "releases/deployment-history/backend-fails-closed.json").read_text(encoding="utf-8")
        )
        self.assertEqual(transaction["status"], "failed")
        self.assertEqual(transaction["rollback"]["status"], "not_needed")
        self.assertEqual(transaction["database"]["status"], "environment_failed")
        self.assertIsNone(transaction["database"]["backup"])

    def test_backend_without_pending_migrations_records_not_required(self):
        source = self.root / "backend-release-source"
        source.mkdir()
        (source / "requirements.txt").write_text("example==1\n", encoding="utf-8")
        (source / "schemas.py").write_text("schema = 1\n", encoding="utf-8")
        release_path = self.root / "releases/backend-releases" / "abcdef1-backend-test"
        release_path.mkdir(parents=True)
        assembly = ReleaseAssembly(
            "backend",
            "abcdef1-backend-test",
            release_path,
            {"source_tree_sha256": "source-hash"},
        )
        plan = MigrationPlan(
            ("0025_admin_transfer_note",),
            ("0025_admin_transfer_note",),
            (),
        )

        with patch(
            "deployment.production_deploy.require_production_database_environment",
            return_value=(
                {"DATABASE_URL": "sqlite:////tmp/elysium-test.sqlite3"},
                "sqlite:////tmp/elysium-test.sqlite3",
            ),
        ), patch(
            "deployment.production_deploy.target_heads_for_backend",
            return_value=("0025_admin_transfer_note",),
        ), patch(
            "deployment.production_deploy.assemble_backend_release",
            return_value=assembly,
        ), patch(
            "deployment.production_deploy._install_backend_dependencies",
        ), patch(
            "deployment.production_deploy.freeze_release",
        ), patch(
            "deployment.production_deploy.analyze_database_against_backend",
            return_value=plan,
        ), patch(
            "deployment.production_deploy.run_migrations_if_needed",
            return_value=MigrationRunResult(plan, None, None, False),
        ), patch(
            "deployment.production_deploy._systemctl",
        ):
            transaction = deploy(
                DeploymentOptions(
                    **{
                        **self.options("backend-no-migration", ("backend/main.py",)).__dict__,
                        "backend_source": source,
                    }
                )
            )

        self.assertEqual(transaction["status"], "succeeded")
        migration_stage = next(
            stage for stage in transaction["stages"] if stage["name"] == "database_migration"
        )
        self.assertEqual(migration_stage["migration_status"], "not_required")
        self.assertIsNone(transaction["database"]["backup"])
        self.assertEqual(transaction["database"]["upgrade"]["status"], "not_required")

    def test_manual_frontend_rollback_creates_a_new_immutable_transaction(self):
        old_dist = self.root / "old-dist"
        old_dist.mkdir()
        (old_dist / "index.html").write_text("<main>old</main>\n", encoding="utf-8")
        old = assemble_frontend_release(
            root=self.root,
            release_id="1111111-old",
            deployment_id="old-deployment",
            git_commit="1111111",
            dist_source=old_dist,
            node_version="20",
            package_lock_sha256="1" * 64,
            api_schema_sha256="2" * 64,
            compatible_backend_api="1",
            build_budget={"passed": True},
        )
        atomic_component_link(self.root, "frontend", old.release_id)
        deploy(self.options("new-deployment", ("frontend/src/App.jsx",)))

        rollback = rollback_component(root=self.root, deployment_id="new-deployment", component="frontend")

        self.assertEqual(rollback["status"], "succeeded")
        self.assertEqual((self.root / "frontend-current").resolve(), old.path)
        path = self.root / "releases/deployment-history/rollback-new-deployment-frontend.json"
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o444)

    def test_backend_rollback_restarts_backend_service_after_switch(self):
        old_release = self.root / "releases/backend-releases/1111111-old"
        new_release = self.root / "releases/backend-releases/2222222-new"
        old_release.mkdir(parents=True)
        new_release.mkdir(parents=True)
        atomic_component_link(self.root, "backend", new_release.name)
        original = deployment_transaction(
            deployment_id="backend-deploy",
            git_commit="2222222",
            trigger="test",
            impact={"components": ["backend"], "validation_profiles": ["full"]},
            before={
                "backend_current": {
                    "release_id": old_release.name,
                    "path": str(old_release.relative_to(self.root)),
                }
            },
        )
        original["rollback"]["targets"] = {
            "backend_current": {
                "release_id": old_release.name,
                "path": str(old_release.relative_to(self.root)),
            }
        }
        original["after"] = {
            "backend_current": {
                "release_id": new_release.name,
                "path": str(new_release.relative_to(self.root)),
            }
        }
        write_transaction(self.root / "releases/deployment-history/backend-deploy.json", original, finalized=True)

        with patch("deployment.production_rollback._systemctl") as systemctl:
            rollback = rollback_component(root=self.root, deployment_id="backend-deploy", component="backend")

        self.assertEqual(rollback["status"], "succeeded")
        self.assertEqual((self.root / "backend-current").resolve(), old_release)
        systemctl.assert_called_once_with("restart", "elysiumm-backend.service")

    def test_rollback_rejects_path_traversal_in_transaction_targets(self):
        transaction = deployment_transaction(
            deployment_id="unsafe-target",
            git_commit="2222222",
            trigger="test",
            impact={"components": ["backend"]},
            before={},
        )
        transaction["rollback"]["targets"] = {
            "backend_current": {"release_id": "../../outside-release"},
        }
        write_transaction(self.root / "releases/deployment-history/unsafe-target.json", transaction, finalized=True)

        with self.assertRaises(ProductionRollbackError):
            rollback_component(root=self.root, deployment_id="unsafe-target", component="backend")

        with self.assertRaises(ProductionRollbackError):
            rollback_component(root=self.root, deployment_id="../outside", component="backend")

    def test_systemd_restart_targets_only_units_in_the_impact_set(self):
        options = self.options("systemd-restart", ("deployment/systemd/elysiumm-mediamtx.service",))
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "systemd_sources": {
                    "elysiumm-backend.service": self.root / "backend.service",
                    "elysiumm-mediamtx.service": self.root / "mediamtx.service",
                },
            }
        )

        with patch("deployment.production_deploy._systemctl") as systemctl:
            restarted = _restart_changed_systemd_units(options, skip_backend=True)

        self.assertEqual(restarted, ["elysiumm-mediamtx.service"])
        systemctl.assert_called_once_with("restart", "elysiumm-mediamtx.service")

    def test_full_validation_scope_does_not_imply_infrastructure_mutation(self):
        options = self.options("full-validation", ("docs/operator-note.md",))
        self.assertFalse(
            _infra_change_requested(
                {"components": ["frontend", "backend", "infra"], "matched_rules": []},
                options,
            )
        )

    def test_infrastructure_rule_requires_an_explicit_target(self):
        options = self.options("infra-target-required", ("deployment/nginx/elysiumm.conf",))
        with self.assertRaisesRegex(ProductionDeployError, "explicit"):
            _validate_infrastructure(options)
        self.assertTrue(
            _infra_change_requested(
                {
                    "components": ["frontend", "backend", "infra"],
                    "matched_rules": [{"id": "nginx-infrastructure"}],
                },
                options,
            )
        )

    def test_changed_backend_unit_is_restarted_after_daemon_reload(self):
        options = self.options("backend-unit-restart", ("deployment/systemd/elysiumm-backend.service",))
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "systemd_sources": {
                    "elysiumm-backend.service": self.root / "backend.service",
                },
            }
        )

        with patch("deployment.production_deploy._systemctl") as systemctl:
            restarted = _restart_changed_systemd_units(options)

        self.assertEqual(restarted, ["elysiumm-backend.service"])
        systemctl.assert_called_once_with("restart", "elysiumm-backend.service")

    def test_backend_switch_defers_restart_until_new_unit_is_applied(self):
        new_release = self.root / "releases/backend-releases/abcdef1-backend-new"
        new_release.mkdir(parents=True)
        assembly = ReleaseAssembly(
            "backend",
            new_release.name,
            new_release,
            {"source_tree_sha256": "3" * 64},
        )
        candidate_unit = self.root / "backend.service"
        candidate_unit.write_text("[Service]\nExecStart=/new/backend\n", encoding="utf-8")
        options = self.options(
            "backend-unit-order",
            ("backend/main.py", "deployment/systemd/elysiumm-backend.service"),
        )
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "systemd_sources": {"elysiumm-backend.service": candidate_unit},
                "legacy_systemd_root": self.root / "systemd",
                "legacy_nginx_root": self.root / "nginx",
                "legacy_proc_root": None,
            }
        )
        events: list[str] = []

        with (
            patch(
                "deployment.production_deploy.require_production_database_environment",
                return_value=({}, "sqlite:////tmp/unused.sqlite3"),
            ),
            patch("deployment.production_deploy._backend_release", return_value=(assembly, object())),
            patch("deployment.production_deploy._validate_infrastructure"),
            patch("deployment.production_deploy._apply_infrastructure", side_effect=lambda *_args: events.append("apply") or {}),
            patch("deployment.production_deploy._systemctl", side_effect=lambda *_args: events.append("restart")),
            patch("deployment.production_deploy.subprocess.run"),
        ):
            transaction = deploy(options)

        self.assertEqual(transaction["status"], "succeeded")
        self.assertEqual(events, ["apply", "restart"])

    def test_new_music_unit_is_enabled_and_restarted_before_backend_unit(self):
        new_release = self.root / "releases/backend-releases/abcdef1-backend-music"
        music_entry = new_release / "backend/music_node/server.cjs"
        music_entry.parent.mkdir(parents=True)
        music_entry.write_text("// fixture\n", encoding="utf-8")
        assembly = ReleaseAssembly(
            "backend",
            new_release.name,
            new_release,
            {"source_tree_sha256": "3" * 64},
        )
        backend_unit = self.root / "backend.service"
        music_unit = self.root / "music-api.service"
        backend_unit.write_text("[Service]\n", encoding="utf-8")
        music_unit.write_text("[Service]\n", encoding="utf-8")
        options = self.options(
            "music-unit-first-deploy",
            (
                "backend/music_node/server.cjs",
                "deployment/systemd/elysiumm-backend.service",
                "deployment/systemd/elysiumm-music-api.service",
            ),
        )
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "systemd_sources": {
                    "elysiumm-backend.service": backend_unit,
                    "elysiumm-music-api.service": music_unit,
                },
                "systemd_target_dir": self.root / "systemd",
                "legacy_systemd_root": self.root / "legacy-systemd",
                "legacy_nginx_root": self.root / "legacy-nginx",
                "legacy_proc_root": None,
            }
        )
        events: list[tuple[str, str] | str] = []

        with (
            patch(
                "deployment.production_deploy.require_production_database_environment",
                return_value=({}, "sqlite:////tmp/unused.sqlite3"),
            ),
            patch("deployment.production_deploy._backend_release", return_value=(assembly, object())),
            patch("deployment.production_deploy._validate_infrastructure"),
            patch(
                "deployment.production_deploy._apply_infrastructure",
                side_effect=lambda *_args: events.append("apply") or {},
            ),
            patch("deployment.production_deploy._systemctl", side_effect=lambda *args: events.append(args)),
            patch(
                "deployment.production_deploy._legacy_path_audit",
                return_value={"clean": True, "findings": []},
            ),
            patch(
                "deployment.production_deploy.subprocess.run",
                side_effect=lambda args, **_kwargs: events.append(tuple(args))
                or subprocess.CompletedProcess(args, 0),
            ),
        ):
            transaction = deploy(options)

        self.assertEqual(transaction["status"], "succeeded")
        self.assertEqual(
            events,
            [
                "apply",
                ("systemctl", "daemon-reload"),
                ("enable", "elysiumm-music-api.service"),
                ("restart", "elysiumm-music-api.service"),
                ("restart", "elysiumm-backend.service"),
            ],
        )

    def test_new_tusd_runtime_is_enabled_and_restarted_before_backend_unit(self):
        new_release = self.root / "releases/backend-releases/abcdef1-backend-tusd"
        tusd_binary = new_release / "backend/bin/tusd"
        tusd_binary.parent.mkdir(parents=True)
        tusd_binary.write_bytes(b"verified tusd")
        tusd_binary.chmod(0o755)
        assembly = ReleaseAssembly(
            "backend",
            new_release.name,
            new_release,
            {"source_tree_sha256": "3" * 64},
        )
        backend_unit = self.root / "backend.service"
        tusd_unit = self.root / "tusd.service"
        backend_unit.write_text("[Service]\n", encoding="utf-8")
        tusd_unit.write_text("[Service]\n", encoding="utf-8")
        binary_artifact = self.root / "tusd-artifact"
        binary_artifact.write_bytes(b"verified tusd")
        binary_sha256 = hashlib.sha256(binary_artifact.read_bytes()).hexdigest()
        options = self.options(
            "tusd-unit-first-deploy",
            (
                "backend/admin_tus.py",
                "deployment/systemd/elysiumm-backend.service",
                "deployment/systemd/elysiumm-tusd.service",
            ),
        )
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "systemd_sources": {
                    "elysiumm-backend.service": backend_unit,
                    "elysiumm-tusd.service": tusd_unit,
                },
                "systemd_target_dir": self.root / "systemd",
                "tusd_binary_source": binary_artifact,
                "tusd_binary_sha256": binary_sha256,
                "legacy_systemd_root": self.root / "legacy-systemd",
                "legacy_nginx_root": self.root / "legacy-nginx",
                "legacy_proc_root": None,
            }
        )
        events: list[tuple[str, ...] | str] = []

        with (
            patch(
                "deployment.production_deploy.require_production_database_environment",
                return_value=({}, "sqlite:////tmp/unused.sqlite3"),
            ),
            patch("deployment.production_deploy._backend_release", return_value=(assembly, object())),
            patch("deployment.production_deploy._validate_infrastructure"),
            patch(
                "deployment.production_deploy._apply_infrastructure",
                side_effect=lambda *_args: events.append("apply") or {},
            ),
            patch("deployment.production_deploy._systemctl", side_effect=lambda *args: events.append(args)),
            patch(
                "deployment.production_deploy._legacy_path_audit",
                return_value={"clean": True, "findings": []},
            ),
            patch(
                "deployment.production_deploy.subprocess.run",
                side_effect=lambda args, **_kwargs: events.append(tuple(args))
                or subprocess.CompletedProcess(args, 0),
            ),
        ):
            transaction = deploy(options)

        self.assertEqual(transaction["status"], "succeeded")
        self.assertEqual(
            events,
            [
                "apply",
                ("systemctl", "daemon-reload"),
                ("enable", "elysiumm-tusd.service"),
                ("restart", "elysiumm-tusd.service"),
                ("restart", "elysiumm-backend.service"),
            ],
        )

    def test_tusd_unit_candidate_requires_verified_binary_before_backend_switch(self):
        tusd_unit = self.root / "tusd.service"
        tusd_unit.write_text("[Service]\n", encoding="utf-8")
        options = self.options(
            "tusd-artifact-required",
            ("backend/admin_tus.py", "deployment/systemd/elysiumm-tusd.service"),
        )
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "systemd_sources": {"elysiumm-tusd.service": tusd_unit},
                "systemd_target_dir": self.root / "systemd",
            }
        )

        with patch(
            "deployment.production_deploy._legacy_path_audit",
            return_value={"clean": True, "findings": []},
        ):
            with self.assertRaisesRegex(ProductionDeployError, "CI-verified runtime artifact"):
                deploy(options)

        self.assertFalse((self.root / "backend-current").exists())

    def test_backend_with_music_sidecar_fails_before_switch_when_unit_is_missing(self):
        release = self.root / "releases/backend-releases/abcdef1-backend-music"
        music_entry = release / "backend/music_node/server.cjs"
        music_entry.parent.mkdir(parents=True)
        music_entry.write_text("// fixture\n", encoding="utf-8")
        assembly = ReleaseAssembly(
            "backend",
            release.name,
            release,
            {"source_tree_sha256": "3" * 64},
        )
        options = DeploymentOptions(
            **{
                **self.options("music-unit-required", ("backend/music_node/server.cjs",)).__dict__,
                "systemd_target_dir": self.root / "systemd",
            }
        )

        with (
            patch(
                "deployment.production_deploy.require_production_database_environment",
                return_value=({}, "sqlite:////tmp/unused.sqlite3"),
            ),
            patch("deployment.production_deploy._backend_release", return_value=(assembly, object())),
            patch(
                "deployment.production_deploy._legacy_path_audit",
                return_value={"clean": True, "findings": []},
            ),
        ):
            with self.assertRaisesRegex(ProductionDeployError, "systemd unit is not installed"):
                deploy(options)

        self.assertFalse((self.root / "backend-current").exists())
        transaction = json.loads(
            (self.root / "releases/deployment-history/music-unit-required.json").read_text(encoding="utf-8")
        )
        self.assertEqual(transaction["status"], "failed")

    def test_health_guard_install_is_executable(self):
        source = self.root / "health-guard.py"
        source.write_text("#!/usr/bin/env python3\n", encoding="utf-8")
        source.chmod(0o644)
        target = self.root / "usr/local/sbin/elysium-health-guard"
        options = DeploymentOptions(
            **{
                **self.options("health-guard-install", ("scripts/elysium_health_guard.py",)).__dict__,
                "health_guard_source": source,
                "health_guard_target": target,
                "health_guard_service": "elysiumm-health-guard.service",
            }
        )
        transaction = {"rollback": {}}

        with (
            patch("deployment.infrastructure_validation._validate_infrastructure"),
            patch(
                "deployment.infrastructure_apply._systemd_state",
                return_value={"enabled": True, "active": True},
            ),
        ):
            _apply_infrastructure(options, transaction)

        self.assertEqual(stat.S_IMODE(target.stat().st_mode), 0o755)

    def test_infrastructure_preflights_candidate_nginx_config(self):
        bin_dir = self.root / "fake-bin"
        bin_dir.mkdir()
        seen = self.root / "nginx-first-call"
        self._executable(
            bin_dir / "nginx",
            "#!/usr/bin/env bash\n"
            "set -euo pipefail\n"
            "if [[ ! -e \"$FAKE_NGINX_SEEN\" ]]; then\n"
            "  : > \"$FAKE_NGINX_SEEN\"\n"
            "  [[ \" $* \" == *\" -c \"* ]] || exit 41\n"
            "fi\n",
        )
        self._executable(bin_dir / "systemctl", "#!/usr/bin/env bash\nexit 0\n")
        candidate = self.root / "candidate-nginx.conf"
        candidate.write_text("server { listen 8080; }\n", encoding="utf-8")
        target = self.root / "etc/nginx/elysium.conf"
        options = self.options("infra-candidate", ("deployment/nginx/elysiumm.conf",))
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "nginx_source": candidate,
                "nginx_target": target,
            }
        )

        with patch.dict(
            os.environ,
            {"PATH": f"{bin_dir}:{os.environ['PATH']}", "FAKE_NGINX_SEEN": str(seen)},
        ):
            transaction = deploy(options)

        self.assertEqual(transaction["status"], "succeeded")
        self.assertEqual(target.read_text(encoding="utf-8"), "server { listen 8080; }\n")

    def test_initial_backend_unit_allows_only_the_expected_missing_current_error(self):
        options = self.options("initial-backend-current", ("deployment/systemd/elysiumm-backend.service",))
        expected = (
            "elysiumm-backend.service: Command "
            f"{self.root / 'backend-current/.venv/bin/python'} is not executable: No such file or directory"
        )

        self.assertTrue(
            _allow_initial_backend_current_verify_failure(
                options,
                "elysiumm-backend.service",
                expected,
            )
        )
        self.assertFalse(
            _allow_initial_backend_current_verify_failure(
                options,
                "elysiumm-backend.service",
                f"{expected}\nother validation error",
            )
        )
        (self.root / "backend-current").symlink_to("missing-release")
        self.assertFalse(
            _allow_initial_backend_current_verify_failure(
                options,
                "elysiumm-backend.service",
                expected,
            )
        )

    def test_failed_nginx_reload_removes_newly_installed_config(self):
        bin_dir = self.root / "fake-bin"
        bin_dir.mkdir()
        failed_once = self.root / "nginx-reload-failed-once"
        self._executable(bin_dir / "nginx", "#!/usr/bin/env bash\nexit 0\n")
        self._executable(
            bin_dir / "systemctl",
            "#!/usr/bin/env bash\n"
            "if [[ \"${1:-}\" == reload && ! -e \"$FAKE_RELOAD_MARKER\" ]]; then\n"
            "  : > \"$FAKE_RELOAD_MARKER\"\n"
            "  exit 42\n"
            "fi\n"
            "exit 0\n",
        )
        candidate = self.root / "candidate-nginx.conf"
        candidate.write_text("server { listen 8081; }\n", encoding="utf-8")
        target = self.root / "etc/nginx/elysium.conf"
        options = self.options("infra-rollback", ("deployment/nginx/elysiumm.conf",))
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "nginx_source": candidate,
                "nginx_target": target,
            }
        )

        with patch.dict(
            os.environ,
            {"PATH": f"{bin_dir}:{os.environ['PATH']}", "FAKE_RELOAD_MARKER": str(failed_once)},
        ):
            with self.assertRaises(ProductionDeployError):
                deploy(options)

        self.assertFalse(target.exists())
        transaction = json.loads(
            (self.root / "releases/deployment-history/infra-rollback.json").read_text(encoding="utf-8")
        )
        self.assertEqual(transaction["rollback"]["status"], "succeeded")

    def test_partial_infrastructure_apply_restores_targets_changed_before_failure(self):
        bin_dir = self.root / "fake-bin"
        bin_dir.mkdir()
        self._executable(bin_dir / "nginx", "#!/usr/bin/env bash\nexit 0\n")
        self._executable(bin_dir / "systemctl", "#!/usr/bin/env bash\nexit 0\n")
        first_candidate = self.root / "first.conf"
        second_candidate = self.root / "second.conf"
        first_candidate.write_text("server { listen 8082; }\n", encoding="utf-8")
        second_candidate.write_text("server { listen 8083; }\n", encoding="utf-8")
        first_target = self.root / "etc/nginx/first.conf"
        blocked_parent = self.root / "blocked-parent"
        blocked_parent.write_text("not a directory\n", encoding="utf-8")
        second_target = blocked_parent / "second.conf"
        options = self.options("infra-partial-apply", ("deployment/nginx/elysiumm.conf",))
        options = DeploymentOptions(
            **{
                **options.__dict__,
                "nginx_sources": {first_target: first_candidate, second_target: second_candidate},
            }
        )

        with patch.dict(os.environ, {"PATH": f"{bin_dir}:{os.environ['PATH']}"}):
            with self.assertRaises(ProductionDeployError):
                deploy(options)

        self.assertFalse(first_target.exists())
        transaction = json.loads(
            (self.root / "releases/deployment-history/infra-partial-apply.json").read_text(encoding="utf-8")
        )
        self.assertEqual(transaction["rollback"]["status"], "succeeded", transaction)
        self.assertIn("config_backup", transaction["rollback"])

    def test_backend_restart_failure_restores_old_current_and_restarts_it(self):
        old_release = self.root / "releases/backend-releases/1111111-old"
        new_release = self.root / "releases/backend-releases/2222222-new"
        old_release.mkdir(parents=True)
        new_release.mkdir(parents=True)
        atomic_component_link(self.root, "backend", old_release.name)
        assembly = ReleaseAssembly(
            "backend",
            new_release.name,
            new_release,
            {"source_tree_sha256": "3" * 64},
        )
        bin_dir = self.root / "fake-bin"
        bin_dir.mkdir()
        failed_once = self.root / "backend-restart-failed-once"
        invocations = self.root / "systemctl-invocations"
        self._executable(
            bin_dir / "systemctl",
            "#!/usr/bin/env bash\n"
            "printf '%s\\n' \"$*\" >> \"$FAKE_SYSTEMCTL_LOG\"\n"
            "if [[ \"${1:-}\" == restart && ! -e \"$FAKE_RESTART_MARKER\" ]]; then\n"
            "  : > \"$FAKE_RESTART_MARKER\"\n"
            "  exit 43\n"
            "fi\n"
            "exit 0\n",
        )
        options = self.options("backend-restart-fails", ("backend/main.py",))

        with (
            patch(
                "deployment.production_deploy.require_production_database_environment",
                return_value=({}, "sqlite:////tmp/unused.sqlite3"),
            ),
            patch("deployment.production_deploy._backend_release", return_value=(assembly, object())),
            patch.dict(
                os.environ,
                {
                    "PATH": f"{bin_dir}:{os.environ['PATH']}",
                    "FAKE_RESTART_MARKER": str(failed_once),
                    "FAKE_SYSTEMCTL_LOG": str(invocations),
                },
            ),
        ):
            with self.assertRaises(ProductionDeployError):
                deploy(options)

        self.assertEqual((self.root / "backend-current").resolve(), old_release)
        self.assertEqual(
            invocations.read_text(encoding="utf-8").splitlines(),
            ["restart elysiumm-backend.service", "restart elysiumm-backend.service"],
        )
        self.assertFalse((self.root / "frontend-current").exists())
        transaction = json.loads(
            (self.root / "releases/deployment-history/backend-restart-fails.json").read_text(encoding="utf-8")
        )
        self.assertEqual(transaction["status"], "failed")
        self.assertEqual(transaction["rollback"]["status"], "succeeded")

    def test_backend_switch_restarts_installed_internal_music_service(self):
        old_release = self.root / "releases/backend-releases/1111111-old"
        new_release = self.root / "releases/backend-releases/2222222-new"
        old_release.mkdir(parents=True)
        new_release.mkdir(parents=True)
        music_entry = new_release / "backend/music_node/server.cjs"
        music_entry.parent.mkdir(parents=True)
        music_entry.write_text("// fixture\n", encoding="utf-8")
        atomic_component_link(self.root, "backend", old_release.name)
        assembly = ReleaseAssembly(
            "backend",
            new_release.name,
            new_release,
            {"source_tree_sha256": "3" * 64},
        )
        systemd_dir = self.root / "systemd"
        systemd_dir.mkdir()
        (systemd_dir / "elysiumm-music-api.service").write_text(
            "[Service]\nExecStart=/usr/bin/node\n", encoding="utf-8"
        )
        options = DeploymentOptions(
            **{
                **self.options("backend-restarts-music", ("backend/music_node/server.cjs",)).__dict__,
                "systemd_target_dir": systemd_dir,
                "legacy_systemd_root": self.root / "legacy-systemd",
                "legacy_nginx_root": self.root / "legacy-nginx",
                "legacy_proc_root": None,
            }
        )

        with (
            patch(
                "deployment.production_deploy.require_production_database_environment",
                return_value=({}, "sqlite:////tmp/unused.sqlite3"),
            ),
            patch("deployment.production_deploy._backend_release", return_value=(assembly, object())),
            patch("deployment.production_deploy._systemctl") as systemctl,
        ):
            transaction = deploy(options)

        self.assertEqual(transaction["status"], "succeeded")
        self.assertEqual(
            [call.args for call in systemctl.call_args_list],
            [
                ("enable", "elysiumm-music-api.service"),
                ("restart", "elysiumm-music-api.service"),
                ("restart", "elysiumm-backend.service"),
            ],
        )

    def test_backend_dependency_install_runs_pinned_music_api_npm_lock(self):
        release_root = self.root / "backend-release"
        python = release_root / ".venv/bin/python"
        python.parent.mkdir(parents=True)
        python.write_text("fixture\n", encoding="utf-8")
        requirement_lock = release_root / "backend/requirements.txt"
        requirement_lock.parent.mkdir(parents=True)
        requirement_lock.write_text("\n", encoding="utf-8")
        node_project = release_root / "backend/music_node"
        node_project.mkdir(parents=True)
        (node_project / "package.json").write_text("{}\n", encoding="utf-8")
        (node_project / "package-lock.json").write_text("{}\n", encoding="utf-8")
        assembly = ReleaseAssembly("backend", "fixture", release_root, {})

        with patch(
            "deployment.runtime_dependencies.subprocess.run",
            side_effect=[
                subprocess.CompletedProcess([], 0, stdout="", stderr=""),
                subprocess.CompletedProcess([], 0, stdout="v22.1.0\n", stderr=""),
                subprocess.CompletedProcess([], 0, stdout="", stderr=""),
            ],
        ) as run, patch(
            "deployment.runtime_dependencies.shutil.which",
            side_effect=lambda name, path=None: str(release_root / ".node/bin" / name),
        ), patch(
            "deployment.runtime_dependencies.install_node_runtime",
            return_value=(release_root / ".node", {"version": "22.23.3"}),
            create=True,
        ) as install_node, patch(
            "deployment.runtime_dependencies.write_release_manifest",
        ) as write_manifest:
            _install_backend_dependencies(assembly, requirement_lock, {})

        self.assertEqual(run.call_count, 3)
        npm_call = next(
            call.args[0]
            for call in run.call_args_list
            if Path(call.args[0][0]).name == "npm"
        )
        self.assertEqual(Path(npm_call[0]).name, "npm")
        self.assertEqual(npm_call[1], "ci")
        self.assertIn("--omit=dev", npm_call)
        self.assertEqual(npm_call[-1], str(node_project))
        install_node.assert_called_once_with(release_root)
        self.assertEqual(npm_call[0], str(release_root / ".node/bin/npm"))
        self.assertEqual(assembly.manifest["node_runtime"]["version"], "22.23.3")
        write_manifest.assert_called_once_with(release_root / "RELEASE.json", assembly.manifest)
        npm_environment = run.call_args.kwargs["env"]
        self.assertTrue(npm_environment["PATH"].startswith(str(release_root / ".node/bin") + ":"))

    def test_backend_dependency_install_rejects_unsupported_node_runtime(self):
        release_root = self.root / "backend-release-old-node"
        python = release_root / ".venv/bin/python"
        python.parent.mkdir(parents=True)
        python.write_text("fixture\n", encoding="utf-8")
        requirement_lock = release_root / "backend/requirements.txt"
        requirement_lock.parent.mkdir(parents=True)
        requirement_lock.write_text("\n", encoding="utf-8")
        node_project = release_root / "backend/music_node"
        node_project.mkdir(parents=True)
        (node_project / "package.json").write_text("{}\n", encoding="utf-8")
        (node_project / "package-lock.json").write_text("{}\n", encoding="utf-8")
        assembly = ReleaseAssembly("backend", "fixture", release_root, {})

        with patch(
            "deployment.runtime_dependencies.subprocess.run",
            side_effect=[
                subprocess.CompletedProcess([], 0, stdout="", stderr=""),
                subprocess.CompletedProcess([], 0, stdout="v20.19.0\n", stderr=""),
            ],
        ), patch(
            "deployment.runtime_dependencies.shutil.which",
            side_effect=lambda name, path=None: f"/usr/bin/{name}",
        ), patch(
            "deployment.runtime_dependencies.install_node_runtime",
            return_value=(release_root / ".node", {"version": "22.23.3"}),
            create=True,
        ), self.assertRaisesRegex(ProductionDeployError, "Node.js 22 or newer"):
            _install_backend_dependencies(assembly, requirement_lock, {})

    def test_backend_rollback_restarts_installed_internal_music_service(self):
        old_release = self.root / "releases/backend-releases/1111111-old"
        new_release = self.root / "releases/backend-releases/2222222-new"
        old_release.mkdir(parents=True)
        new_release.mkdir(parents=True)
        music_entry = old_release / "backend/music_node/server.cjs"
        music_entry.parent.mkdir(parents=True)
        music_entry.write_text("// fixture\n", encoding="utf-8")
        atomic_component_link(self.root, "backend", new_release.name)
        original = deployment_transaction(
            deployment_id="backend-music-deploy",
            git_commit="2222222",
            trigger="test",
            impact={"components": ["backend"], "validation_profiles": ["full"]},
            before={
                "backend_current": {
                    "release_id": old_release.name,
                    "path": str(old_release.relative_to(self.root)),
                }
            },
        )
        original["rollback"]["targets"] = {
            "backend_current": {
                "release_id": old_release.name,
                "path": str(old_release.relative_to(self.root)),
            }
        }
        original["after"] = {
            "backend_current": {
                "release_id": new_release.name,
                "path": str(new_release.relative_to(self.root)),
            }
        }
        write_transaction(
            self.root / "releases/deployment-history/backend-music-deploy.json",
            original,
            finalized=True,
        )
        service_path = self.root / "systemd/elysiumm-music-api.service"
        service_path.parent.mkdir()
        service_path.write_text("[Service]\n", encoding="utf-8")

        with patch("deployment.production_rollback.MUSIC_API_UNIT_PATH", service_path), patch(
            "deployment.production_rollback._systemctl"
        ) as systemctl:
            rollback = rollback_component(
                root=self.root,
                deployment_id="backend-music-deploy",
                component="backend",
            )

        self.assertEqual(rollback["status"], "succeeded")
        self.assertEqual(
            [call.args for call in systemctl.call_args_list],
            [
                ("enable", "elysiumm-music-api.service"),
                ("restart", "elysiumm-music-api.service"),
                ("restart", "elysiumm-backend.service"),
            ],
        )

    def test_backend_rollback_disables_sidecar_for_legacy_release(self):
        old_release = self.root / "releases/backend-releases/1111111-old"
        old_release.mkdir(parents=True)
        atomic_component_link(self.root, "backend", old_release.name)
        service_path = self.root / "systemd/elysiumm-music-api.service"
        service_path.parent.mkdir()
        service_path.write_text("[Service]\n", encoding="utf-8")

        with patch("deployment.production_rollback.MUSIC_API_UNIT_PATH", service_path), patch(
            "deployment.production_rollback._systemctl"
        ) as systemctl:
            _sync_music_api_service_to_current_backend(self.root)

        systemctl.assert_called_once_with("disable --now", "elysiumm-music-api.service")

    def test_backend_rollback_restarts_tusd_from_current_backend_release(self):
        release = self.root / "releases/backend-releases/1111111-with-tusd"
        binary = release / "backend/bin/tusd"
        binary.parent.mkdir(parents=True)
        binary.write_bytes(b"tusd")
        binary.chmod(0o755)
        atomic_component_link(self.root, "backend", release.name)
        service_path = self.root / "systemd/elysiumm-tusd.service"
        service_path.parent.mkdir()
        service_path.write_text("[Service]\n", encoding="utf-8")

        with patch("deployment.production_rollback.TUSD_UNIT_PATH", service_path), patch(
            "deployment.production_rollback._systemctl"
        ) as systemctl:
            _sync_tusd_service_to_current_backend(self.root)

        self.assertEqual(
            [call.args for call in systemctl.call_args_list],
            [
                ("enable", "elysiumm-tusd.service"),
                ("restart", "elysiumm-tusd.service"),
            ],
        )

    def test_backend_rollback_disables_tusd_for_legacy_release(self):
        release = self.root / "releases/backend-releases/1111111-legacy"
        release.mkdir(parents=True)
        atomic_component_link(self.root, "backend", release.name)
        service_path = self.root / "systemd/elysiumm-tusd.service"
        service_path.parent.mkdir()
        service_path.write_text("[Service]\n", encoding="utf-8")

        with patch("deployment.production_rollback.TUSD_UNIT_PATH", service_path), patch(
            "deployment.production_rollback._systemctl"
        ) as systemctl:
            _sync_tusd_service_to_current_backend(self.root)

        systemctl.assert_called_once_with("disable --now", "elysiumm-tusd.service")


if __name__ == "__main__":
    unittest.main()
