import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
shared_candidates = [
    os.environ.get("OPENWRT_RELEASE_AUTOMATION_SRC"),
    ROOT / ".openwrt-release-automation" / "src",
    ROOT.parent / "openwrt-release-automation" / "src",
]
for candidate in shared_candidates:
    if candidate and Path(candidate).is_dir():
        sys.path.insert(0, str(candidate))
        break
else:
    raise RuntimeError("openwrt-release-automation shared source not found; set OPENWRT_RELEASE_AUTOMATION_SRC")
import openwrt_targets
from openwrt_release_automation.adapters import targets_registry as watch


def bump(version):
    major, minor, patch = (int(part) for part in version.split("."))
    return f"{major}.{minor}.{patch + 1}"


def sort_versions(values):
    return sorted(values, key=openwrt_targets.version_key)


class OpenWrtWatcherTests(unittest.TestCase):
    def next_versions(self, rows):
        by_type = {row["pkgtype"]: row for row in rows}
        return by_type, bump(by_type["ipk"]["openwrtVersion"]), bump(by_type["apk"]["openwrtVersion"])

    def test_plan_advances_both_supported_series(self):
        rows = openwrt_targets.load()
        by_type, next_ipk, next_apk = self.next_versions(rows)
        change = watch.plan({"stable_version": next_apk, "oldstable_version": next_ipk}, rows)
        self.assertEqual(change.versions, sort_versions([next_ipk, next_apk]))
        updated_by_type = {row["pkgtype"]: row for row in change.rows}
        self.assertEqual(updated_by_type["ipk"]["openwrtVersion"], next_ipk)
        self.assertEqual(updated_by_type["apk"]["openwrtVersion"], next_apk)
        self.assertEqual(updated_by_type["apk"]["sdkImageBranch"], by_type["apk"]["sdkImageBranch"])
        self.assertTrue(updated_by_type["apk"]["sdkSwap"])
        self.assertFalse(change.manual)

    def test_plan_is_noop_when_current(self):
        rows = openwrt_targets.load()
        by_type = {row["pkgtype"]: row for row in rows}
        change = watch.plan({
            "stable_version": by_type["apk"]["openwrtVersion"],
            "oldstable_version": by_type["ipk"]["openwrtVersion"],
        }, rows)
        self.assertEqual(change.versions, [])

    def test_plan_leaves_new_series_for_manual_review(self):
        rows = openwrt_targets.load()
        by_type = {row["pkgtype"]: row for row in rows}
        change = watch.plan({
            "stable_version": "26.04.0",
            "oldstable_version": by_type["apk"]["openwrtVersion"],
        }, rows)
        self.assertEqual(change.manual, ["26.04.0"])

    def test_apply_writes_registry_and_matrix(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "metadata").mkdir()
            (root / "metadata/openwrt-targets.json").write_text(
                (ROOT / "metadata/openwrt-targets.json").read_text())
            current = openwrt_targets.load(root)
            by_type, next_ipk, next_apk = self.next_versions(current)
            change = watch.plan({"stable_version": next_apk, "oldstable_version": next_ipk}, current)
            watch.apply(root, change)
            updated = openwrt_targets.load(root)
            matrix = openwrt_targets.workflow_matrix(updated)["include"]
            self.assertEqual({row["openwrt_version"] for row in matrix}, {next_ipk, next_apk})
            self.assertEqual({row["sdk_swap"] for row in matrix}, {True})
            self.assertEqual({row["sdk_image_branch"] for row in matrix},
                             {by_type["ipk"]["sdkImageBranch"], by_type["apk"]["sdkImageBranch"]})


if __name__ == "__main__":
    unittest.main(verbosity=2)
