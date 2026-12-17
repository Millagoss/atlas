"""Regression checks for scans where the top links favor a single viewpoint."""
import unittest

import numpy as np

from alignment_replay import audit_views


class ReplayAuditTest(unittest.TestCase):
    def setUp(self):
        self.poses = np.tile(np.eye(4), (5, 1, 1))
        self.meta = dict(poses=self.poses, intrinsics=np.tile(np.eye(3), (5, 1, 1)),
                         training_size=[50, 50], analysisSize=[100, 100], dimensions=[50, 50])
        self.boxes = np.tile([[10, 10, 30, 30], [60, 10, 80, 30]], (5, 1, 1))
        self.world = np.array([[10., 10., 1.], [35., 10., 1.]])
        self.links = np.asarray([[(127 << 25) | (10 << 15) | (x << 5) | 1, 0, 0]
                                 for x in (10, 35)], dtype=np.uint32)

    def test_detects_drift_even_in_camera_with_no_stored_votes(self):
        self.poses[2, 0, 3] = 25
        self.poses[3, 2, 3] = -2
        checks = audit_views(self.world, self.meta, self.boxes, self.links)
        self.assertEqual([c["hit"] for c in checks], [True, True])
        for check in checks:
            self.assertEqual(check["matches"], [True, False, False])

    def test_wrong_link_does_not_pass_based_on_a_later_correct_vote(self):
        self.links[0, 1] = self.links[0, 0]
        self.links[0, 0] = self.links[1, 0]
        checks = audit_views(self.world, self.meta, self.boxes, self.links)
        self.assertFalse(checks[0]["hit"])
        self.assertTrue(all(checks[0]["matches"]))


if __name__ == "__main__":
    unittest.main()
