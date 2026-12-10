# gufo-viz

Visualize a [gUFO](https://nemo-ufes.github.io/gufo/)-founded OWL ontology directly
from Turtle as UML-style class diagrams: **Turtle -> SVG or offline HTML**.
The HTML viewer provides module views, pan/zoom, class/IRI search, source details,
and an explicit inventory of mapping limitations.

gufo-viz also shows a Camille Event-B development and runs a simulation of its
machines. The viewer lists contexts, variables, invariants, and events, and
steps through the state space computed by ProB.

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
  --cache-root <path>      root for cit:cachePath files (parent of the input root)
  --omit-source-text       leave the located section out of the HTML
  --strict                fail on mapping limitations without replacing output
  --open                  open saved output in the default browser
```

On select, the HTML panel reads `https://hiltonroscoe.com/ns/gufo/coverage#clauseNumber`
on the class and joins that string to one clause individual in `clauses.ttl` beside
`--input-root`. The clause's `https://hiltonroscoe.com/ns/gufo/citation#locator` and
`cit:locatedIn` select the evaluation copy recorded in `references.ttl`,
`references-abox.ttl`, or `citations.ttl`. The panel adds the clause number, the
locator, `cit:sourceDigest`, `cit:cachePath`, and `cit:canonicalUrl`. The canonical
URL is a link. The page keeps `connect-src 'none'`, so the viewer does not fetch it.
When the cache file is present and the SHA-256 of its raw bytes matches, the panel
shows the text of the one element located by `element()` or `xpath()`. `element()`
checks `xml:id`, then a no-namespace `id`, and does not load a DTD. A missing file
leaves the digest and the clause number. A different digest says the cache does not
match and shows no text. Pass `--omit-source-text` for the pages artifact: the HTML
may show the hash, the clause number, and the canonical URL, and it does not embed
the section.

```powershell
node .\dist\cli.js render --config .\ci\viz.json `
  --input-root .\ontology --omit-source-text `
  --format html -o .\site\index.html
```

`clauses.ttl` and the citation module stay out of the diagram. A missing sidecar
leaves the diagram unchanged. `--cache-root` defaults to the parent of the input
root, which is the repository root when the input root is `ontology/`.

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
import { loadStores, createDiagram, annotateSources, renderSvg, renderHtml } from 'gufo-viz';

const store = loadStores(['ontology/foundational.ttl']);
const diagram = annotateSources(createDiagram(store, 'My ontology'), store, { inputRoot: 'ontology' });
const svg = await renderSvg(diagram);
const html = renderHtml('My ontology', [{ name: 'overview', diagram, svg }]);
// diagram.diagnostics exposes omissions and unavailable definitions.
```

## Event-B

Simulation uses **ProB** `probcli` **1.16.1**. That release installs and runs
in this environment, and it is the simulator. Camille stays the text the viewer
shows. `probcli` animates classical B and Rodin-exported Event-B packages, so
gufo-viz translates each machine and the contexts it sees into a classical B
machine whose operations are the events, then model-checks that image:

```text
probcli machine.mch -mc <limit> -bf -nodead -strict -dot state_space space.dot
```

`-nodead` keeps a state in which no event is enabled. That is a finished trace,
and it is how a failed analysis disables `run`. `-strict` still rejects an
invariant violation. Breadth-first search with operation order left unshuffled
makes the explored graph repeatable for a given ProB version. Bare carrier sets
are given a finite scope, `--carrier-size` elements each (default 1), because
ProB cannot enumerate an unbounded deferred set. Partition axioms of the form
`partition(S,{a},{b},...)` become an equality and pairwise inequalities, so
those sets are not scoped that way.

The HTML page replays the graph ProB returns. Each enabled-event button is one
ProB transition, including the parameter values ProB chose. Restart and Back
walk that same graph. Switching machines loads the state space ProB computed
for that machine. Refinement is shown on the model; each machine is simulated
from its own events and from the contexts it sees.

Install ProB 1.16.1 and point `PROBCLI` at `probcli` (or pass `--probcli`).
The Linux tarball is
`https://stups.hhu-hosting.de/downloads/prob/tcltk/releases/1.16.1/ProB.linux64.tar.gz`.
The Windows zip is
`https://stups.hhu-hosting.de/downloads/prob/tcltk/releases/1.16.1/ProB.windows64.zip`
(`ProB/probcli.exe`). That build keeps its DLLs in `ProB/lib`, so gufo-viz adds
the executable's folder and `lib` to the ProB process PATH.
The B parser needs Java 8 or newer. The formulas sent to ProB are the
quantifier-free subset used by the example: membership, equality, conjunction,
equivalence, `BOOL`, assignment `≔`, and nondeterministic assignment `:∈`.
A formula outside that subset stops the simulation with an error.

From this checkout, with `PROBCLI` set:

```powershell
$env:PROBCLI = 'C:\path\to\probcli.exe'
node .\dist\cli.js eventb .\examples\eventb\query-processing `
  -o .\out\query-processing.html --open
```

```text
gufo-viz eventb [file.camille | directory ...] [options]
  -o, --output <path>       eventb.html or eventb.json by default
  --format <html|json>      html by default; json is the ProB state space
  --machine <name>          machine selected when the page opens
  --project <name>          page title
  --carrier-size <n>        elements in each bare carrier set (1..20, default 1)
  --max-states <n>          ProB state limit per machine (default 500)
  --probcli <path>          probcli executable
  --open                    open the saved file in the default browser
```

The example is the XQuery query-processing development. `analyze` is enabled
from `idle` and establishes `analyzed` or `failed`. `run` is enabled only from
`analyzed`. The concrete machine adds `staticError` and the gluing invariant
`phase = failed ⇔ staticError = TRUE`.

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
npm test             # mapping, renderer, Event-B simulation, CLI and failure-path tests
npm run typecheck    # tsc --noEmit
npm run test:package # clean tarball install, offline HTML/SVG/JSON smoke check
```

Test fixtures (`test/fixtures/`) are copies of gufo-sgml's `foundational.ttl` and
`declarative-core.ttl`, plus a reference OntoUML JSON captured from `tonto-cli generate`.

CI tests Windows and Linux on Node 20 and 24, and installs ProB 1.16.1 for the
simulation test. Set `PROBCLI` to that `probcli` when running the tests locally.
The package smoke check clears PATH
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
