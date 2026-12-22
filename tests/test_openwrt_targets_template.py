import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import openwrt_targets


class OpenWrtTargetsTemplateTests(unittest.TestCase):
    def test_local_copy_carries_shared_template_marker(self):
        self.assertEqual(openwrt_targets.TEMPLATE_VERSION, "1.0.0")
        self.assertEqual(openwrt_targets.TEMPLATE_PROFILE, "pkgtype-sdk")

    def test_matrix_matches_metadata(self):
        rows = openwrt_targets.load()
        matrix = openwrt_targets.workflow_matrix(rows)["include"]
        self.assertEqual(len(matrix), len(rows))


if __name__ == "__main__":
    unittest.main(verbosity=2)