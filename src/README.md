# SPOT-Q satellite

This application serves the SPOT-Q functions through SPARQL `SERVICE`. See the
[repository README](../README.md) to run it and for the list of functions.

It combines:

- [`@spot-demonstrator/satellite-protocol`](../packages/satellite-protocol) for the HTTP and query contract of a
  Functional Satellite
- [`@spot-demonstrator/spatial-core`](../packages/spatial-core) for SPOT-AM and SPOT-SG normalization,
  coordinate conversion, extents, and spatial relations
- Oxigraph for the local snapshot of the graph

The [SPOT-Q vocabulary](../semantic/spot-q.ttl) describes the functions.
`GET /fs/spot-q` returns the same information as a SPARQL service
description.

## Query forms

Each function is a property function. The subject is a space, and a blank node
holds the descriptor terms:

```sparql
?space spot-q:within [ spot-q:target ?room ; spot-q:limit 100 ] .
```

A bound subject is tested. An unbound subject enumerates the spaces, up to
`spot-q:limit` (default 100). Variables in the descriptor take their values
from the solution, for example from a `VALUES` block in the same `SERVICE`
block.

Some functions also have a scalar form for hosts that support extension
functions in `SERVICE`:

```sparql
BIND(spot-q:distance(?a, ?b) AS ?d)
BIND(spot-q:absolutePosition(?space) AS ?position)
```

`spot-q:nearby` also has a table-valued form,
`spot-q:nearby(?center, radius, limit) AS (?space ?distance)`, for hosts that
know the Functional Satellite contract.

## Transformation matrices

`spot-q:transformationMatrix` returns a `gom:columnMajorArray` matrix between
two connected spaces:

```sparql
?source spot-q:transformationMatrix [
  spot-q:target ?target ;
  spot-q:value ?matrix
] .
```

The satellite rejects disconnected spaces and invalid matrices.

Leave `?source` and `?target` unbound to request a bulk result. The satellite
returns one row for each space. Each target is the root of the source scene.
A federated query can join this table to many local resources with one
`SERVICE` request.

`spot-q:root` names the frame of the result. It need not be a scene root. Name
a space that appears in more than one tree, such as a sheet that is placed in
its document and in the building, to resolve the result through that space.

## Behavior

- The satellite and the dataset that a query reads must use the same resource
  IRIs. Otherwise the `SERVICE` results do not join with the graph.
- An IRI that names no space in the loaded graph matches nothing. A property
  function returns no rows, and a scalar function returns no value.
- An invalid query, such as a function without a required descriptor term,
  gets status 400.
- With `--endpoint` and `SPOTQ_RELOAD_INTERVAL_MS`, the satellite reads
  `/health` of the first endpoint. It reloads the full graph when
  `sourceDigest` or `datasetDigest` changes. Incremental updates are not
  implemented.

## Known limit

The satellite accepts a property function only as one connected pattern.
Comunica can move a `FILTER` on a result variable into the `SERVICE` clause.
The satellite then rejects the query with status 400. Use `spot-q:nearby` with
`spot-q:radius` for distance limits, as the competency questions do.
