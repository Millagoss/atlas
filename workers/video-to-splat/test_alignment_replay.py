"""Regression checks for scans where the top links favor a single viewpoint."""
import unittest

import numpy as np

from alignment_replay import audit_views, match_chairs
from chair_tiles import CHAIR, MAX_TILES, propose_tiles, refine_chairs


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


class TileTest(unittest.TestCase):
    def test_empty_proposal_does_not_infer_or_invent_objects(self):
        grid = np.zeros((128, 128), np.uint8)
        tiles = propose_tiles(grid, 1920, 1080)
        labels, scores = refine_chairs(np.zeros((20, 40, 3)), tiles, (20, 10), self.fail)
        self.assertEqual(labels.shape, (10, 20))
        self.assertFalse(labels.any() or scores.any())

    def test_portrait_and_landscape_tiles_cover_edges_and_respect_budget(self):
        for w, h in [(1080, 1920), (1920, 1080), (250, 1000)]:
            grid = np.zeros((128, 128), np.uint8)
            grid[-6:, -6:] = CHAIR
            self.assertTrue(any(x+e == w and y+e == h
                                for x, y, e in propose_tiles(grid, w, h)))
            grid.fill(CHAIR)
            tiles = propose_tiles(grid, w, h)
            self.assertLessEqual(len(tiles), MAX_TILES)
            self.assertEqual(len(set(tiles)), len(tiles))
            for x, y, edge in tiles:
                self.assertTrue(0 <= x <= w-edge and 0 <= y <= h-edge)

    def test_overlap_uses_center_context_for_both_chair_and_background(self):
        source = np.zeros((16, 24, 3), np.uint8)
        source[:, :8] = 1

        def infer(tile):
            chair = tile[0, 0, 0]
            return (np.full((16, 16), CHAIR if chair else 0, np.uint8),
                    np.full((16, 16), 255 if chair else 180, np.uint8))

        for tiles in [[(0, 0, 16), (8, 0, 16)], [(8, 0, 16), (0, 0, 16)]]:
            mask, score = refine_chairs(source, tiles, (24, 16), infer)
            self.assertEqual((mask[8, 8], score[8, 8]), (CHAIR, 255))
            self.assertEqual((mask[8, 15], score[8, 15]), (0, 180))


class InstanceCheckTest(unittest.TestCase):
    def setUp(self):
        self.boxes = np.array([[[0, 0, 10, 10], [10, 0, 20, 10]],
                               [[10, 0, 20, 10], [0, 0, 10, 10]]])
        self.xy = np.array([[[4, 5], [5, 5], [11, 5], [12, 5]],
                            [[11, 5], [12, 5], [4, 5], [5, 5]]])
        self.objects = [dict(id="left", label=CHAIR, count=2),
                        dict(id="right", label=CHAIR, count=2)]

    def check(self):
        return match_chairs(self.xy, np.ones((2, 4), bool), self.boxes,
                            np.array([1, 1, 2, 2]), self.objects)

    def test_identity_follows_the_chair_when_screen_order_reverses(self):
        self.assertEqual(self.check()[1]["id"], "right")

    def test_rejects_two_groups_on_one_chair(self):
        self.xy[:, 2:] = self.xy[:, :2]
        with self.assertRaisesRegex(ValueError, "same chair"):
            self.check()

    def test_rejects_identity_swap_or_background_across_views(self):
        for x in [5, 25]:
            self.xy[1, :2, 0] = x
            with self.assertRaisesRegex(ValueError, "consistent"):
                self.check()

    def test_rejects_unexpected_extra_group(self):
        self.objects.append(dict(id="sofa", label=CHAIR, count=2))
        with self.assertRaisesRegex(ValueError, "Expected 2"):
            self.check()


if __name__ == "__main__":
    unittest.main()
