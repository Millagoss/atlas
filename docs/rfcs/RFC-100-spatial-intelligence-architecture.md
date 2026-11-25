# RFC-100 — Spatial Intelligence Architecture

**Status:** Draft

**Phase:** 3

**Author:** Atlas Team

---

# Purpose

Define the architecture that transforms Atlas from a depth-based renderer into a semantic spatial understanding engine.

This RFC introduces the concepts, terminology, data structures, and extension points required for future intelligent scene reconstruction.

No implementation is included in this RFC.

---

# Goals

Phase 3 should enable Atlas to reason about a property scene rather than simply render geometry.

Future features should build upon a common semantic model instead of raw depth maps.

---

# Current Pipeline

Image (`ingest-image`)

↓

Depth Estimation (`generate-depth`) & Semantic Segmentation (`generate-semantics`)

↓

Scene Analysis (`analyze-scene`)

↓

Scene Object Assembly (`assemble-scene-objects`)

↓

Spatial Scene (`build-spatial-scene`)

↓

Runtime Viewer

---

# Future Pipeline

Image

↓

Depth Estimation

↓

Semantic Analysis

↓

Scene Understanding

↓

Scene Objects

↓

Spatial Scene

↓

Runtime Viewer

---

# Core Concepts

## Semantic Region

A semantic region represents a classified area of an image.

Examples:

- Sky
- Building
- Ground
- Vegetation
- Road
- Water
- Roof
- Window

Each region has:

- identifier
- confidence
- polygon or mask
- bounding box
- metadata

---

## Scene Object

A Scene Object represents a logical entity within the property.

Examples:

- Main Building
- Garage
- Fence
- Tree
- Swimming Pool
- Driveway

Scene Objects reference one or more Semantic Regions.

---

## Scene Graph

The Scene Graph evolves from a collection of meshes into a hierarchy of Scene Objects.

Example:

Scene

├── Building

│ ├── Roof

│ ├── Walls

│ └── Windows

├── Ground

├── Trees

└── Sky

---

## Spatial Metadata

Every Scene Object may expose:

- centroid
- bounds
- orientation
- estimated scale
- confidence
- depth range

---

# Design Principles

- Modular
- AI-model agnostic
- Renderer agnostic
- Extensible
- Backward compatible
- Testable

---

# Future Extension Points

The architecture should support future integration of:

- Semantic segmentation models
- Object detection
- Instance segmentation
- Sky replacement
- Ground estimation
- Occlusion filling
- Multi-image reconstruction
- Gaussian splatting
- NeRF-based reconstruction

without redesigning the existing system.

---

# Out of Scope

This RFC does not define:

- Specific AI models
- Rendering changes
- UI changes
- Performance optimizations

Those will be addressed in future milestones.

---

# Success Criteria

This RFC is complete when:

- Core terminology is defined.
- Data flow is documented.
- Scene object model is established.
- Extension points are identified.
- Future milestones can reference this RFC without redefining concepts.
