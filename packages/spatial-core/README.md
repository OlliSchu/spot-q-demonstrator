# Spatial core

This package contains the spatial calculations of SPOT-Q:

- normalization of SPOT-AM qualitative placements
- resolution of SPOT-SG transformation chains
- conversion into Asset Space coordinates
- transformation matrices and world positions
- relative matrices between connected spaces
- transformations of points, vectors, normals, and directional lengths
- world-space extents (AABB) and spatial relations
- spatial index abstractions
- occurrence views that keep every appearance path

The package has no HTTP routes, no Oxigraph loading, and no SPARQL
serialization. The SPOT-Q satellite contains these parts.

Relative transformations reject disconnected spaces, invalid affine matrices,
singular matrices, and zero-length output vectors.

## Spaces with several places

A space has one place for each appearance of the highest rank that leads to
the same root as its priority winner. The rank is Asset Appearance, then
Entity Appearance, then Document Appearance. A standard detail that appears
six times in its building has six places. A plan that appears in its
building and on a sheet has one, because the sheet ranks lower. A space that
appears inside a repeated space repeats with it.

`hydrateSpatialSceneWorldData` writes the places of each space to
`scene.entityWorldExtents`. The first place is the chain of priority
winners, so it is the same as the `worldMatrix` of the winner.

The query engine uses every place:

- A distance is the distance between the nearest places.
- A relation, such as `within` or `intersects`, holds when it holds for one
  pair of places.
- `disconnected` holds only when no place of one space connects to a place
  of the other.
- `nearby` gives each space once, at its nearest place. The result names the
  appearances of that place in `appearancePath`.
- `nearbyInFrame` uses every chain of appearances that reaches the frame.
