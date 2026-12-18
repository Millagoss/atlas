"""Bounded high-resolution chair refinement for the offline alignment experiment."""

import cv2 as cv
import numpy as np


CHAIR = 19  # SegFormer ADE20K index.
TILE_EDGE = 512
MAX_TILES = 6


def predict(session, image, room=False):
    """Return the winning class and top-two margin score on the model output grid."""
    rgb = cv.resize(image, (TILE_EDGE, TILE_EDGE))[:, :, ::-1] / 255.
    inp = ((rgb - [.485, .456, .406]) / [.229, .224, .225]).astype("f")
    logits = session.run(None, {session.get_inputs()[0].name: inp.transpose(2, 0, 1)[None]})[0][0]
    if logits.ndim != 3 or logits.shape[0] != 150 or not np.isfinite(logits).all():
        raise ValueError("Expected finite ADE20K logits")
    ids = logits.argmax(0)
    top = np.partition(logits, -2, axis=0)[-2:]
    scores = np.rint(255 / (1 + np.exp(top[0] - top[1]))).astype(np.uint8)
    if room:
        # Zero is "no evidence" in Atlas. Keep all competing classes for voting.
        return np.where(ids == 0, 150, ids).astype(np.uint8), scores
    return np.where(ids == CHAIR, CHAIR, 0).astype(np.uint8), scores


def combine_room(coarse, refined):
    """Keep room context except for chairs, which need higher-resolution evidence."""
    labels, scores = refined
    dimensions = labels.shape[::-1]
    base, strength = (cv.resize(grid, dimensions, interpolation=cv.INTER_NEAREST_EXACT)
                      for grid in coarse)
    # A crop can correct a false chair. It cannot independently add a second vote.
    use_crop = (labels == CHAIR) | (base == CHAIR)
    return np.where(use_crop, labels, base), np.where(use_crop, scores, strength)


def _starts(size, edge):
    span = size - edge
    steps = int(np.ceil(2 * span / edge))
    return np.linspace(0, span, steps + 1).round().astype(int).tolist()


def propose_tiles(coarse, width, height):
    """Rank overlapping windows by chair pixels in the low-resolution full-frame mask."""
    rows, cols = coarse.shape
    edge = min(TILE_EDGE, width, height)
    candidates = []
    for x in _starts(width, edge):
        for y in _starts(height, edge):
            region = coarse[round(y * rows / height):round((y + edge) * rows / height),
                            round(x * cols / width):round((x + edge) * cols / width)]
            support = np.count_nonzero(region == CHAIR)
            if support >= 6:
                candidates.append((support, x, y, edge))
    return [entry[1:] for entry in sorted(candidates, reverse=True)[:MAX_TILES]]


def refine_chairs(source, tiles, dimensions, infer):
    """Pick the strongest prediction per pixel, penalizing the edges of each crop.

    A background prediction can veto a chair. Overlapping tiles never add extra votes.
    """
    h, w = source.shape[:2]
    labels = np.zeros((h, w), np.uint8)
    scores = np.zeros_like(labels)
    best = np.zeros((h, w), np.float32)
    for x, y, edge in tiles:
        area = np.s_[y:y+edge, x:x+edge]
        mask, score = infer(source[area])
        mask = cv.resize(mask, (edge, edge), interpolation=cv.INTER_NEAREST)
        score = cv.resize(score, (edge, edge), interpolation=cv.INTER_NEAREST)
        distance = np.minimum(np.arange(edge) + 1, edge - np.arange(edge))
        weight = score * np.minimum.outer(distance, distance).clip(max=edge / 4)
        replace = weight > best[area]
        labels[area][replace] = mask[replace]
        scores[area][replace] = score[replace]
        np.maximum(best[area], weight, out=best[area])
    return tuple(cv.resize(grid, dimensions, interpolation=cv.INTER_NEAREST_EXACT)
                 for grid in (labels, scores))
