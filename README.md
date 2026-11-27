# SPOT-Q Demonstrator

This is the SPOT-Q (SPOT Query) satellite demonstrator for Oliver Schulz's dissertation at Design Computation, RWTH Aachen University. The satellite enables spatial queries over [SPOT-AM](https://w3id.org/spot/am) and [SPOT-SG](https://w3id.org/spot/sg) graphs in a shared spatial calculus. The functionalities are described in the accompanying [spot-q.ttl](semantic/spot-q.ttl) file.

## How it works

The Satellite is not a complete SPARQL endpoint and only provides the functionalities described in [spot-q.ttl](semantic/spot-q.ttl). It is intended to be used by calling the functionalities via the SPARQL 'SERVICE' call ([SPARQL 1.1 Federated Query](https://www.w3.org/TR/sparql11-federated-query/)), but it can also be used standalone without going through an actual SPARQL engine beforehand. The Satellite accepts Basic Graph Patterns (BGP) or BINDs, even though preliminary research has shown that the BGP pattern is better supported by various SPARQL engines (see [Schulz et al., 2026](https://doi.org/10.5281/zenodo.22679757)). These functionalities are similar to the idea of RPC (Remote Procedure Call), but are only intended for use within SPARQL. This opens up functionalities that would otherwise be impossible in SPARQL without an extension.

## Run

Use Node.js 22 or later. In the repository folder, install the dependencies and start the satellite on a Turtle file:

```sh
npm install
npm start -- --path data/fixtures/domhof.ttl
```

The satellite listens on `http://localhost:4001/fs/spot-q`. To read the graph from a SPARQL endpoint instead, give its URL:

```sh
npm start -- --endpoint http://localhost:4000/sparql
```

| Option             | Environment variable       | Default | Description                                                                 |
| ------------------ | -------------------------- | ------- | --------------------------------------------------------------------------- |
| `--path <ttl>`     | `SPOTQ_DATASET_PATHS`      |         | Turtle file to load. Repeat the option for more files.                      |
| `--endpoint <url>` | `SPOTQ_DATASET_ENDPOINTS`  |         | SPARQL endpoint to copy the graph from. Repeat the option for more.         |
| `--port <number>`  | `SPOTQ_OBSERVATORY_PORT`   | `4001`  | HTTP port.                                                                  |
|                    | `SPOTQ_RELOAD_INTERVAL_MS` | `0`     | Interval to check the endpoint for a new dataset digest. `0` never reloads. |
|                    | `FS_DEBUG`                 | off     | Set to `1` to log each request and function call.                           |

Give either Turtle files or endpoints, not both. `SPOTQ_DATASET_PATHS` and `SPOTQ_DATASET_ENDPOINTS` take comma-separated lists. The satellite also serves:

- `GET /fs/spot-q`: the SPARQL service description with all functions
- `GET /fs/spot-q/health` and `GET /health`: the number of loaded spaces

## Query

Send a query directly to the satellite directly, or call it from a `SERVICE` clause in another engine:

```sparql
PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
PREFIX domhof: <https://example.org/domhof/>

SELECT ?space ?distance WHERE {
  ?space spot-q:nearby [
    spot-q:center domhof:damage-1 ;
    spot-q:radius 2.0 ;
    spot-q:value ?distance
  ] .
}
```

```sparql
SELECT ?room WHERE {
  ?roomSpace spot:represents ?room .
  ?room a bot:Space .
  SERVICE <http://localhost:4001/fs/spot-q> {
    domhof:picture-14-position spot-q:within [ spot-q:target ?roomSpace ] .
  }
}
```

The satellite and the graph must use the same IRIs. Otherwise the results do not join. An IRI that names no space in the loaded graph matches nothing.

## Use in another repository

Add this repository as a Git submodule, for example in `vendor/spot-q`. Add the satellite and the packages to the npm workspaces of your repository:

```json
"workspaces": ["vendor/spot-q", "vendor/spot-q/packages/*"]
```

Import by package name, for example
`import { createSpotQObservatoryApp } from "@spot-demonstrator/spot-q-satellite"`.

## Related publications

- Schulz, O., Oraskari, J., Göbels, A., Werbrouck, J., & Beetz, J. (2026) Leveraging the SPARQL SERVICE clause for external computation on Linked Building Data. In _Proceedings of the European Conference on Product and Process Modelling in the Building Industry_. Zenodo. https://doi.org/10.5281/zenodo.22679757

## Acknowledgments

The SPOT ontologies were developed during the SPP 100+ Raumlink and Spatio-B-RAG projects, funded by the Deutsche Forschungsgemeinschaft (DFG, German Research Foundation), project numbers 501812634 and 562882930.

## Authors and license

Oliver Schulz developed this repository with the aid of agentic coding tools (Claude and Codex). All content is the responsibility of Oliver Schulz, [Design Computation, RWTH Aachen University](https://dc.rwth-aachen.de/).

The code is [MIT](LICENSE). The vocabulary in [`semantic/`](semantic/) and the test graph in [`data/`](data/) are [CC BY 4.0](LICENSE-DATA).

## Cite as

Schulz, O. (2026). _SPOT-Q: Spatial queries over SPOT through SPARQL SERVICE_ (Version 0.3.0) [Computer software]. Zenodo. https://doi.org/10.5281/zenodo.24599119

[`CITATION.cff`](CITATION.cff) contains the same metadata in a machine-readable format.
