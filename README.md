# gufo-viz

Visualize a [gUFO](https://nemo-ufes.github.io/gufo/)-founded OWL ontology directly
from Turtle as UML-style class diagrams: **Turtle -> SVG or offline HTML**.
The HTML viewer provides module views, pan/zoom, class/IRI search, source details,
and an explicit inventory of mapping limitations.

No sibling source repository, Tonto installation, Java, native Graphviz, VS Code
extension, rendering server, or ontology upload is required. Layout uses the
packaged Graphviz WebAssembly runtime. Turtle remains the source of truth.
Existing OntoUML JSON export is also supported.

## Install

Requires Node.js >=20. From this source checkout:

```powershell
npm ci
npm run build
```

To install a locally built package elsewhere:

```powershell
npm pack
npm install --global .\gufo-viz-0.1.0.tgz
```

The package is not yet published to npm. Do not rely on `npm install -g gufo-viz`
until a release is published.

## Create a diagram

From this checkout, visualize the two core SGML modules:

```powershell
node .\dist\cli.js render `
  ..\gufo-sgml\ontology\foundational.ttl `
  ..\gufo-sgml\ontology\declarative-core.ttl `
  -o .\out\sgml-core.html --open
```

For the full six-module ontology, use the
[example configuration](examples/sgml.viz.json):

```powershell
node .\dist\cli.js render --config .\examples\sgml.viz.json `
  --input-root ..\gufo-sgml\ontology -o .\out\sgml.html --open

node .\dist\cli.js render --config .\examples\sgml.viz.json `
  --input-root ..\gufo-sgml\ontology --view foundational `
  --format svg -o .\out\sgml-foundational.svg
```

After installing the tarball, replace `node .\dist\cli.js` with `gufo-viz`.
The input root can be **any** folder containing your ontology files; a sibling
ontology checkout is only an example input location, never a tool dependency.

```text
gufo-viz render [module.ttl ...] [options]
  -o, --output <path>      output file (ontology.html / ontology.svg by default)
  --format <html|svg>      html by default
  --config <path>          explicit modules and named views
  --input-root <path>      root for input module paths
  --view <name>            one module/named view, or overview
  --project <name>         diagram title
  --base-iri <iri>         Turtle parser base IRI
  --strict                fail on mapping limitations without replacing output
  --open                  open saved output in the default browser
```

HTML embeds all its SVGs and scripts, so it opens directly through `file:` URLs,
works offline, and can be copied to another machine. Use the view selector for a
module diagram, search to center/highlight a class, drag to pan, and scroll or
use +/- to zoom. "Fit diagram" resets the view; "Save SVG" downloads the current
diagram. Large ontologies are best explored by module or search, not only as one
giant overview.

### Repeatable input configuration

```json
{
  "title": "My ontology",
  "modules": {
    "foundation": "foundation.ttl",
    "domain": "domain.ttl"
  },
  "views": {
    "core": ["foundation", "domain"]
  }
}
```

All modules load before view selection. Each module automatically gets a view;
`overview` contains everything. Optional `views` combine module names. HTML
includes all views unless `--view` selects one; SVG exports just the selected
view. Module views include their definitions and one-hop boundary references.

Paths resolve against `--input-root`, or the configuration's directory if no
root is supplied. Output paths resolve against the current working directory.
Unknown fields, unknown modules, and ambiguous view names are errors.

Inputs are explicit, not a recursive directory scan. The SGML example intentionally
excludes A-boxes, coverage/glossary/clause files, smoke tests, the document-information
prototype, and the auxiliary regex layer. To include document information or regex,
add `document-information` or `content-models` to the configuration's modules.
Do not include both the prototype and its successor unless you intend to merge them.

### Existing JSON CLI

```powershell
node .\dist\cli.js ontology\foundational.ttl -o model.json --package example
```

The default command still writes the existing legacy OntoUML interchange shape.
`--package`, `--project`, and `--base-iri` retain their meanings. For a legacy input
literally named `render`, use `.\render` (an existing bare `render` file also takes
precedence over the rendering command).

### Library

```ts
import { transformGufoToOntouml } from 'gufo-viz';

const project = transformGufoToOntouml(
  ['ontology/foundational.ttl', 'ontology/declarative-core.ttl'],
  { packageName: 'sgml', projectName: 'gufo-sgml' },
);
const json = JSON.stringify(project, null, 2);
```

`transformGufoToOntouml` accepts either an array of file paths or a preloaded `QuadStore`
(see `parseTurtleFile`/`mergeStores`). `transformTurtleText(text, opts)` parses a string.

Standalone rendering:

```ts
import { loadStores, createDiagram, renderSvg, renderHtml } from 'gufo-viz';

const diagram = createDiagram(loadStores(['ontology/foundational.ttl']), 'My ontology');
const svg = await renderSvg(diagram);
const html = renderHtml('My ontology', [{ name: 'overview', diagram, svg }]);
// diagram.diagnostics exposes omissions and unavailable definitions.
```

## What it maps

gufo-viz reads **asserted** T-box axioms. The table describes the existing JSON
mapping; standalone rendering also shows named external endpoints and
`gufo:categorizes` edges, using full IRIs for stable diagram identities.

| OntoUML element   | gUFO axiom source |
|-------------------|--------------------|
| Class `stereotype` | the class's `rdf:type` in gUFO's *taxonomy of types* (`gufo:Kind` → `kind`, `gufo:SubKind` → `subkind`, `gufo:Phase` → `phase`, `gufo:Role` → `role`, `gufo:Category` → `category`, `gufo:PhaseMixin` → `phaseMixin`, `gufo:RoleMixin` → `roleMixin`, `gufo:Mixin` → `mixin`, `gufo:EventType` → `event`, `gufo:SituationType` → `situation`, `gufo:AbstractIndividualType` → `abstract`, `gufo:Type` → `type`). A `gufo:Kind` is refined by its `restrictedTo` (e.g. over `gufo:Relator` → `«relator»`, over `gufo:Quality` → `«quality»`, over `gufo:IntrinsicAspect` → `«mode»`). |
| Class `restrictedTo` | the most specific gUFO *taxonomy of individuals* superclass reached via `rdfs:subClassOf` (`functional-complex`, `collective`, `quantity`, `quality`, `intrinsic-mode`, `extrinsic-mode`, `relator`, `event`, `situation`, `abstract`). |
| Generalization | `rdfs:subClassOf` between two domain (non-gUFO) classes. |
| GeneralizationSet | `owl:disjointUnionOf` (disjoint complete), and `gufo:partitions` (disjoint complete over the partitioned base's subclasses, with the categorizer as the powertype). |
| Relation | an `owl:ObjectProperty` with `rdfs:domain` and `rdfs:range` both domain classes. |
| Relation `stereotype` | `rdfs:subPropertyOf` of a gUFO relational property (`gufo:mediates` → `mediation`, `gufo:inheresIn` → `characterization`, `gufo:isComponentOf` → `componentOf`, `gufo:isCollectionMemberOf` → `memberOf`, `gufo:participatedIn` → `participation`, `gufo:historicallyDependsOn` → `historicalDependence`, `gufo:externallyDependsOn` → `externalDependence`). |
| Relation cardinality | `owl:Restriction` (`owl:cardinality` / `min` / `max` / `qualifiedCardinality`) on the domain class for the property; `owl:FunctionalProperty` → range end `0..1`; default `0..*`. |
| Enumeration | an `owl:Class` with `owl:oneOf` → `«enumeration»` with literals (local names of the enumerated individuals). |
| Powertype / higher-order | `gufo:categorizes` (and `gufo:Type`) → a `«type»` class with `isPowertype: true`, `order: "2"`, `restrictedTo: ["type"]`. |

### Rendering fidelity and limitations

This is UML-style notation, not exact parity with the Tonto visualizer and not a
complete encoding of OWL semantics. Generalization sets appear as explicitly
labeled notes with dotted membership links; inheritance uses hollow triangles.
Powertypes are labeled as order 2. Boundary nodes have a different fill and are
marked when their definitions were not loaded.

Rendering combines applicable unqualified cardinality bounds and functional
upper bounds. Qualified bounds are diagnosed, never shown as unqualified totals.
Unasserted `0..*` multiplicities carry a "(default)" marker. Contradictory/invalid
bounds fail rendering rather than presenting a misleading successful diagram.
The legacy JSON cardinality mapping is retained for compatibility.

Warnings appear on stderr and in the HTML limitations panel. `--strict` fails on
any mapping limitation, including unloaded imports. Imports are **never fetched
automatically**; list additional local definitions explicitly if desired.

Datatype attributes, equivalent/anonymous class expressions, union relation
endpoints, unsupported restrictions, and enumeration literals suppressed by
hierarchy compatibility are explicitly diagnosed. A missing/anonymous relation
endpoint is not expanded into guessed relations.

### Scope

**In scope:** class stereotypes, `restrictedTo`, generalizations, generalization sets
(`disjointUnionOf`, `gufo:partitions`), relations with stereotypes and cardinalities,
enumerations, and `gufo:categorizes` powertype emission.

**Deferred (v2):** datatype/attribute properties (`owl:DatatypeProperty`), a direct
PlantUML backend, full higher-order instance rendering, generalization-set inference from
arbitrary disjoint/covering axiom patterns, multi-module package-layout heuristics.

**Out of scope by design:** A-box instance data (OntoUML class diagrams are T-box only;
punned powertype instances are the exception, rendered as higher-order classes) and
reasoning — only **asserted** axioms are rendered (no inferred subclass/equivalence). For a
"model as written" view this is the intended behavior.

## Reusing across gUFO projects

gufo-viz is ontology-agnostic. It keys off the `gufo:` namespace and standard OWL/RDFS
predicates, so any gUFO-founded TTL works — not just gufo-sgml. Point it at one or more
T-box modules and it emits a single OntoUML package. Foundations: `n3` for Turtle parsing,
`commander` for the CLI; no Java, no reasoner, no OWL API.

## Development

```powershell
npm ci
npm run build        # tsc → dist/
npm test             # mapping, renderer, CLI and failure-path tests
npm run typecheck    # tsc --noEmit
npm run test:package # clean tarball install, offline HTML/SVG/JSON smoke check
```

Test fixtures (`test/fixtures/`) are copies of gufo-sgml's `foundational.ttl` and
`declarative-core.ttl`, plus a reference OntoUML JSON captured from `tonto-cli generate`.

CI tests Windows and Linux on Node 20 and 24. The package smoke check clears PATH
and blocks networking during rendering; fixtures are local copies, not sibling
repository dependencies.

## Optional Tonto interoperability

JSON export matches **legacy `tonto-cli` 0.4.14**, which has `importSingle`.
The historical workflow reported a PlantUML CLI failure; it is not needed for
the renderer here. Current [`tonto-language`](https://github.com/nemo-ufes/tonto)
uses `tonto` and does not provide that legacy JSON import workflow.
[Tonto Visualizer](https://github.com/nemo-ufes/tonto-visualizer) has its own
published CLI for `.tonto` files, but gufo-viz does not currently export the
current Tonto DSL. Neither Tonto package is a dependency of gufo-viz.

## License

MIT for gufo-viz. See [third-party notices](THIRD-PARTY-NOTICES.txt) for the
separately installed Viz.js/Graphviz renderer.
