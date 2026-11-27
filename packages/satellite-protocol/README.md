# Satellite protocol

This package contains the Functional Satellite behavior that does not depend on
a domain:

- service descriptions
- parsing of the supported query shapes
- execution of functions and property functions
- serialization of SPARQL results
- HTTP routing
- forwarding helpers for hosts

The SPOT-Q satellite uses this package. The package does not know SPOT. A
Functional Satellite for another domain can use it without changes.

The package uses RDF/JS terms. It does not define a separate RDF data model.

See [`examples/minimal-satellite.ts`](examples/minimal-satellite.ts) for a
satellite with one scalar function and one property function. Run it in this
folder:

```sh
npx tsx examples/minimal-satellite.ts
```
