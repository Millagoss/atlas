"""Geometry-only RFC-101 checks. No GPU, video files or network required."""
import unittest

import numpy as np

from correspondence import Camera, project_splats
from splat_reconstruction import _serialize_splat_bytes


def camera(index, offset=0, size=(320, 180)):
    pose = np.eye(4)
    pose[0, 3] = offset
    w,h = size
    return Camera(index, pose, np.array([[100., 0, w/4], [0, 100., h/4], [0, 0, 1]]),
                  (w//2, h//2), size)


def export(points, scales, cap=240000):
    n = len(points)
    args = (np.array(points, np.float32), np.repeat(np.array(scales)[:,None], 3, axis=1),
            np.tile([1.,0,0,0],(n,1)), np.array([[i,0,0,255] for i in range(n)], np.uint8), cap)
    replay = {}
    data, count = _serialize_splat_bytes(*args, replay=replay)
    assert (data, count) == _serialize_splat_bytes(*args)
    return data, replay["center"], replay["scale"]


class CorrespondenceTest(unittest.TestCase):
    def test_alignment_after_export_sort_and_cap(self):
        # Independent targets in JPEG pixels. Source index encoded only in red for the oracle.
        points = [[-.31, .17, 2], [.4, -.28, 2], [0, .32, 2], [0, -.5, 2]]
        data,center,scale = export(points,[.02,.04,.03,.05],3)
        ids = list(data[24::32])
        self.assertEqual(len(ids),3)
        self.assertNotEqual(ids, sorted(ids))
        for size in ((320,180),(180,320)):
            views = [camera(i,d,size) for i,d in [(0,-.1),(12,0.),(31,.1)]]
            links = project_splats(data,center,scale,views)
            self.assertEqual(links.nbytes,36)
            for row,source in zip(links,ids):
                x,y,_ = points[source]
                self.assertEqual({word & 31 for word in row},{0,12,31})
                for word in row:
                    offset = {0:-.1,12:0,31:.1}[word & 31]
                    self.assertEqual(word >> 25,127)
                    self.assertLessEqual(abs(((word >> 5)&1023)-(size[0]/2+100*(x+offset))),1)
                    self.assertLessEqual(abs(((word >> 15)&1023)-(size[1]/2+100*y)),1)

    def test_foreground_blocks_hidden_point_and_rejects_outside(self):
        data,center,scale = export([[0,0,3],[0,0,2],[0,0,-1],[10,0,1]], [.03,.04,.01,.02])
        links = project_splats(data,center,scale,[camera(0),camera(4,.01)])
        for source,row in zip(data[24::32],links):
            self.assertEqual(np.count_nonzero(row),2 if source==1 else 0)
            if source==1:
                # RFC-101 wire layout, with a half-pixel tolerance at pixel edges.
                self.assertIn(int(row[0]),[(127<<25)|(y<<15)|(160<<5) for y in (89,90)])

    def test_duplicate_pose_does_not_vote_twice_and_view_span_is_used(self):
        args = export([[.01,.01,2]], [.015])
        self.assertEqual(np.count_nonzero(project_splats(*args,[camera(1),camera(2)])),1)
        row=project_splats(*args,[camera(i,i*.05) for i in range(8)])[0]
        self.assertEqual(set(row & 31),{0,3,7})

    def test_bad_geometry_or_camera_mapping_is_rejected(self):
        args = export([[.01,.01,2]], [.015])
        for views in ([camera(32)], [camera(4),camera(4)], [camera(1,size=(1025,640))]):
            with self.assertRaises(ValueError):
                project_splats(*args,views)
        with self.assertRaises(ValueError):
            project_splats(b"bad",[0,0,0],1,[camera(1)])


if __name__ == "__main__":
    unittest.main()
