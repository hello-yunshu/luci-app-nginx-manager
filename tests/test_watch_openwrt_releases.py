import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import openwrt_targets
import watch_openwrt_releases as watch


class OpenWrtWatcherTests(unittest.TestCase):
    def test_plan_advances_both_supported_series(self):
        rows = openwrt_targets.load()
        change = watch.plan({"stable_version": "25.12.7", "oldstable_version": "24.10.8"}, rows)
        self.assertEqual(change.versions, ["24.10.8", "25.12.7"])
        by_type = {row["pkgtype"]: row for row in change.rows}
        self.assertEqual(by_type["ipk"]["openwrtVersion"], "24.10.8")
        self.assertEqual(by_type["apk"]["openwrtVersion"], "25.12.7")
        self.assertEqual(by_type["apk"]["sdkImageBranch"], "v25.12.0")
        self.assertTrue(by_type["apk"]["sdkSwap"])
        self.assertFalse(change.manual)

    def test_plan_is_noop_when_current(self):
        rows = openwrt_targets.load()
        change = watch.plan({"stable_version": "25.12.0", "oldstable_version": "24.10.5"}, rows)
        self.assertEqual(change.versions, [])

    def test_plan_leaves_new_series_for_manual_review(self):
        rows = openwrt_targets.load()
        change = watch.plan({"stable_version": "26.04.0", "oldstable_version": "25.12.0"}, rows)
        self.assertEqual(change.manual, ["26.04.0"])

    def test_apply_writes_registry_and_matrix(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "metadata").mkdir()
            (root / "metadata/openwrt-targets.json").write_text(
                (ROOT / "metadata/openwrt-targets.json").read_text())
            current = openwrt_targets.load(root)
            change = watch.plan({"stable_version": "25.12.7", "oldstable_version": "24.10.8"}, current)
            watch.apply(root, change)
            updated = openwrt_targets.load(root)
            matrix = openwrt_targets.workflow_matrix(updated)["include"]
            self.assertEqual({row["openwrt_version"] for row in matrix}, {"24.10.8", "25.12.7"})
            self.assertEqual({row["sdk_swap"] for row in matrix}, {True})
            self.assertEqual({row["sdk_image_branch"] for row in matrix}, {"v24.10.5", "v25.12.0"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
