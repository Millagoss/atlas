# Task

**ID:** T-M2.3.1

**Title:** Runtime Viewer Orientation Fix

**Related Milestone:** M2.3

---

# Objective

Resolve the remaining issue where the Runtime Viewer renders uploaded property scenes upside down.

This is a bug fix, not a feature.

The solution must identify the root cause rather than compensating with arbitrary rotations.

---

# Problem

Manual testing confirms:

- The uploaded image is correct.
- AI depth generation is correct.
- SpatialScene generation completes successfully.
- The Runtime Viewer displays the generated scene upside down.

Previous attempts adjusted viewer transforms but did not eliminate the issue.

---

# Investigation

Audit the complete transformation pipeline:

Image

&#8595;

Depth preprocessing

&#8595;

DepthAsset

&#8595;

SpatialScene

&#8595;

Layer generation

&#8595;

Geometry construction

&#8595;

UV generation

&#8595;

Texture upload

&#8595;

Three.js Mesh

&#8595;

Viewer

Determine exactly where the coordinate inversion occurs.

---

# Requirements

## Coordinate Validation

Verify every coordinate space.

Document:

- Image origin
- Depth map orientation
- Geometry vertex orientation
- UV orientation
- Texture orientation
- World-space orientation

---

## Root Cause

Do not apply another viewer rotation.

Fix the actual transformation that causes the inversion.

The uploaded image should appear in the same orientation inside the Runtime Viewer.

---

## Texture

Verify:

- texture.flipY
- UV coordinates
- ImageBitmap orientation

Ensure texture orientation matches geometry orientation.

---

## Geometry

Verify:

- PlaneGeometry orientation
- Vertex ordering
- Face winding
- Normal direction

---

## Validation Mode

Temporarily add a developer debug mode that can display:

- Mesh axes
- World axes
- Vertex normals

This mode should be disabled by default but remain available for future debugging.

---

## Testing

Verify with:

- Landscape images
- Portrait images
- Square images

The Runtime Viewer should match the uploaded image orientation exactly.

---

# Acceptance Criteria

- Runtime Viewer is no longer upside down.
- No mirrored rendering.
- No camera compensation.
- Geometry and texture orientation are correct.
- Existing rendering quality remains unchanged.
- Build, lint, typecheck and tests pass.

Stop after fixing the orientation bug.
