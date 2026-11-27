# Self-contained ontology visualization: research and implementation plan

Research date: 2026-11-27. The original proposal is preserved below; see the
implementation status for the shipped workflow.

## Implementation status (2026-11-27)

Phases 1-4 below are now implemented. The remainder of this document preserves
the original research and proposal for context.

- `render` writes standalone SVG or offline HTML, with module/core views,
  pan/zoom/reset, class/IRI search, provenance details, and mapping diagnostics.
- Existing JSON commands and library functions remain compatible. The rendering
  path uses stable IRI identities, boundary stubs, and safely combined unqualified
  cardinality bounds without changing the legacy JSON cardinality mapping.
- The six-module SGML rendering has **171 classes, 88 relations, 86
  generalizations, and 3 generalization sets**: the original 166 classes plus
  five boundary stubs (Collections List and four markup parents), three recovered
  relations to List, and six recovered edges to the four markup parents.
  There are 40 explicitly reported mapping/import limitations.
- All 28 tests pass on Node 20.20.1 and Node 24.14.1. Build/typecheck and isolated
  tarball installation pass; packed rendering works with PATH cleared and
  networking blocked. Windows/Linux Node 20/24 CI is configured; Linux execution
  remains a CI verification rather than a claim of a local run.
- Browser checks passed on the generated file URL: eight views, search-centering,
  IRI details, zoom, pan/release, fit/reset, boundary markers, and the limitations
  inventory. No browser errors or HTTP requests occurred.
- The added renderer has no known advisory in the dependency scan; production
  `npm audit --omit=dev` is clean. The existing development-toolchain audit still
  reports six vulnerable packages requiring a separate major-version upgrade.

See the [README](../README.md) for the implemented commands. Publication, exact
Tonto-canvas parity, datatype attributes, reasoning, and the later optional
exports are not included.

## Recommendation

Make **Turtle -> local SVG / self-contained HTML** the primary workflow in
gufo-viz. Keep the existing OntoUML JSON conversion compatible, and make Tonto
interoperability optional rather than a prerequisite.

Use the existing Turtle parsing and mapping code, with a small diagram projection
and a packaged WebAssembly renderer, initially `@viz-js/viz`. This supplies
Graphviz layout and SVG output without installing Java, a native Graphviz
executable, VS Code extensions, or any sibling repository.

The first useful release should produce an HTML file that opens directly in a
browser, with pan/zoom, label search, module views, and a details/limitations
panel. It should also export standalone SVG for documentation. No rendering
server, CDN, or ontology upload should be involved.

**Do not make a new ontology editor.** Turtle remains the source of truth. Manual
diagram arrangement, saved layouts, watch mode, reasoning, and a Tonto exporter
can follow later if needed.

## What the research established

### 1. gufo-viz currently converts; it does not visualize

- [CLI](../src/cli.ts) accepts explicit file paths and writes one JSON project.
  It has no directory discovery, import resolution, rendering, or preview.
- [Library](../src/index.ts) already separates loading and mapping from the CLI.
  Reuse this separation.
- [JSON types](../src/types.ts) deliberately match the legacy `tonto-cli`
  interchange shape, including `Relation`, `__tontoName`, and `diagrams: null`.
  This is not evidence of compatibility with every OntoUML JSON consumer.
- [Mapper](../src/map.ts) merges inputs into one package. Original IRIs and
  per-file provenance are not retained in the output, and several unsupported
  constructs are silently skipped.
- [IDs](../src/ids.ts) are sequential. They are repeatable for the same traversal,
  but not stable under insertion or input-file reordering. Do not use them as
  persistent ontology identities.
- The [README](../README.md) presents global installation as a future option.
  `npm view gufo-viz version` returned E404: it is not currently available from
  the public npm registry.

### 2. The README mixes old and current Tonto workflows

The sibling [Tonto README](../../tonto/README.md) and
[language package](../../tonto/packages/language/package.json) describe
`tonto-language` 0.9.4, whose executable is `tonto`, requiring Node >=22.
Its source and local `--help` expose `check`, `ast`, `format`, `gufo`, and other
modeling commands, **not** legacy `importSingle`, OntoUML JSON import, or
`plantuml`.

The public registry still lists legacy `tonto-cli` 0.4.14, requiring Node >=20.
Installing current `tonto-language` does not replace the legacy import step.
The [migration notes](../../tonto/docs/legacy-tonto-changes.md) document syntax
and semantic differences, including renamed parthood relations, distinct
intrinsic/extrinsic modes, and the current power-type form. Simply writing the
old importer output and calling it current Tonto is not a safe integration.

The README's reported legacy PlantUML failure was **not reproduced in this
research**: there is no globally available `tonto-cli` here. Treat it as a
documented historical limitation, not as a verified defect in current Tonto.
Current Tonto recommends a separate visualizer; it does not promise that its
language extension contains the old Sprotty/PlantUML experience.

### 3. A modern, independently installable Tonto visualizer exists

[tonto-visualizer](https://github.com/nemo-ufes/tonto-visualizer) draws OntoUML
locally using its own SVG canvas and ELK layout. It supports stereotypes,
relations, cardinalities, generalization sets, packages, filters, and manually
saved arrangements.

Its published `@nemo-ufes/tonto-visualizer-cli` 0.3.5 requires Node >=22 and can
render `.tonto` files:

```powershell
tonto-view model.tonto --svg > diagram.svg
```

This is a real option without a source checkout. However:

- It accepts Tonto text, not gufo-viz's OntoUML JSON or Turtle.
- Its CLI package bundles its dependencies, so users do not need its development
  submodule. Development instructions are not consumer installation requirements.
- Its `tonto-view` and `tonto-canvas` library packages are marked private;
  public-registry lookups returned E404 for both. The published CLI does not
  expose a documented library API for rendering an arbitrary view model.
- Its repository was at 0.3.6 while npm's CLI was at 0.3.5. Verify behavior against
  the actual published version before choosing an integration.

Therefore, wrapping the published CLI is possible, but first requires a
**new, version-tested Turtle/JSON -> current Tonto exporter**. That exporter
would add another modeling translation and validation boundary merely to
obtain a picture.

### 4. The SGML input requires explicit scope and honest limitations

The [SGML integration test](../../gufo-sgml/src/test/java/com/hiltonroscoe/gufo/sgml/IntegrationGateTest.java)
names six primary T-box modules:

1. `foundational`
2. `declarative-core`
3. `concrete-syntax`
4. `document-instance`
5. `parsing-events`
6. `normative-social`

Do not blindly select every Turtle file in
[the ontology directory](../../gufo-sgml/ontology). It also contains A-boxes,
coverage/clause/glossary artifacts, a smoke test, and a document-information
prototype alongside its successor.
[content-models.ttl](../../gufo-sgml/ontology/content-models.ttl) is explicitly an
auxiliary generated regex layer, not one of the six imported T-boxes.
[document-information.ttl](../../gufo-sgml/ontology/document-information.ttl)
is a useful additional view, but should be selected deliberately.

Read-only conversion against current source produced:

| Explicit input selection | Classes | Relations | Generalizations | Generalization sets |
|---|---:|---:|---:|---:|
| Foundational + declarative core | 56 | 31 | 25 | 0 |
| Six primary T-box modules | 166 | 85 | 80 | 3 |
| Six modules + regex + document information | 179 | 89 | 81 | 3 |

These are **current mapper outputs**, not proof that all relevant OWL semantics
were captured or that the layouts are readable.

Important gaps found in the code and input:

- `owl:imports` is not followed. Even the foundational file does not import all
  domain modules; one entry file is not a full ontology inventory.
- Normative/social modules reference markup ontology parents that are absent
  from the selected files: `InternationalStandard`, `TechnicalCorrigendum`,
  `NormativePublication`, and `Violation`. Their generalization edges currently
  disappear. A visualization must show external stubs or an explicit diagnostic;
  it must not demand a `gufo-markup` sibling checkout.
- Relations require a declared object property and named, collected domain and
  range. Missing endpoints, Collections Ontology endpoints, and anonymous
  expressions can disappear. `conformsTo`, `conformanceSubject`, and the
  document-information `definition` property use union expressions.
- The eight-file selection declares 40 datatype properties; the mapper emits no
  attributes. This should be disclosed, not mistaken for an empty attribute model.
- Equivalent classes are not represented. Cardinality support is limited, and
  a qualified bound cannot generally be treated as an unqualified total bound.
- Enumeration-in-hierarchy handling deliberately drops literals to fit the
  legacy Tonto representation. Direct visualization should report this loss
  and later support both the hierarchy and its `oneOf` information.

The goal remains an **asserted T-box view**, not OWL reasoning or full OWL-to-UML
equivalence.

## Options considered

| Option | Benefits | Drawbacks | Decision |
|---|---|---|---|
| Wrap legacy `tonto-cli` | Small orchestration change; existing JSON | Legacy DSL/runtime, historical rendering problem, still needs another renderer | Not the primary path |
| Emit current Tonto + depend on published visualizer CLI | Reuses strong OntoUML notation and editor ecosystem; no checkout needed | New exporter, Node >=22, translation losses/validation differences, process orchestration | Optional interoperability later |
| Depend directly on Tonto canvas libraries | Best notation reuse; no DSL intermediate | Libraries are private/unpublished; requires an upstream packaging/API change | Revisit if upstream publishes a supported API |
| Emit PlantUML directly | Familiar UML notation; useful text export | Local image rendering normally needs Java; public servers would disclose input | Optional text export, not default rendering |
| Mermaid | Familiar documentation integration | Less control of OntoUML-specific notation; CLI introduces browser automation | Not the initial backend |
| Direct DOT -> SVG with `@viz-js/viz` | Published MIT JS wrapper with bundled WASM; local Node/browser use; no native install | We own UML labels, generalization-set presentation, and large-model usability | Recommended initial backend |

Graphviz is the layout/rendering mechanism, not an OntoUML semantics engine.
Use UML-style boxes, hollow inheritance triangles, relation-end cardinalities,
and explicit generalization-set labels. The feasibility gate below must verify
that this is usable rather than merely producing a valid SVG. Do not market the
first renderer as exact parity with the Tonto visualizer.

## Proposed user experience

The following commands are **proposed**, not supported today.

From a source checkout:

```powershell
npm ci
npm run build

# Immediate two-module view: no JSON/import/extension steps.
node .\dist\cli.js render `
  ..\gufo-sgml\ontology\foundational.ttl `
  ..\gufo-sgml\ontology\declarative-core.ttl `
  --format html -o .\out\sgml-core.html --open

# Repeatable whole-project/module views from explicit configuration.
node .\dist\cli.js render --config .\examples\sgml.viz.json `
  --input-root ..\gufo-sgml\ontology `
  --format html -o .\out\sgml.html --open

# A static diagram suitable for documentation.
node .\dist\cli.js render --config .\examples\sgml.viz.json `
  --input-root ..\gufo-sgml\ontology `
  --view foundational --format svg -o .\out\sgml-foundational.svg
```

After publication, the same workflow should be available through a pinned local
install or `npx gufo-viz@<version>`, with no source build. Do not advertise that
installation until a published package has passed a clean-install check.

Design constraints:

- Preserve `gufo-viz <files...> -o model.json` and existing library functions.
  Add `render` as an explicit command without changing the default output format.
  Test legacy parsing, including filenames that collide with command names.
- Keep `--package` as the existing JSON package name, not a new filter.
  Use an explicit `--view` for named diagram selections.
- Configuration lists input modules and named views, not machine-specific sibling
  paths. `--input-root` points to any directory containing those files.
  This is external **input data**, not an external runtime/source dependency.
- Paths in configuration resolve relative to `input-root`, or the configuration
  directory if no root is specified. Output paths resolve relative to the caller.
- An example SGML configuration should list the six modules explicitly, expose
  per-module and core views, and make document information/regex optional.
  It must not auto-include A-boxes, prototype, or coverage files.
- `--open` is opt-in. The output is generated first; browser launch failures
  explicitly identify the saved file. Opening is not needed for CI.
- HTML is self-contained and works through `file:` URLs: no `fetch` of adjacent
  JSON, no CDN fonts/scripts, no server required.

## Architecture and fidelity rules

```text
Explicit TTL files / config
          |
          v
Parse + merge + source provenance + diagnostics
          |
          +--> existing OntoUML JSON API/export (compatible)
          |
          v
Diagram projection + view selection
          |
          v
DOT + packaged Graphviz WASM
          |
          +--> SVG
          +--> HTML with embedded SVG, search, details, pan/zoom
```

Keep this small. Start by projecting existing class/relation/generalization/set
objects; add only the metadata needed to preserve IRI identity, provenance,
external references, and diagnostics. Do not introduce a second comprehensive
OWL metamodel or rewrite the working mapper.

The new visualization path needs the following contracts:

1. Use full IRIs as semantic identities; derive safe diagram IDs from them.
   Labels can coincide without merging nodes. Keep legacy JSON IDs unchanged.
2. Record all defining input files for an IRI: many SGML classes are described in
   more than one module. A module view includes its declarations and necessary
   one-hop boundary references, clearly styled as external.
3. Selecting a view changes what is displayed, not what has been loaded for
   mapping. This preserves cross-module endpoints and inheritance.
4. Show referenced named external classes as stubs with their IRI and an
   unavailable-definition indication. Do not invent stereotypes for them.
5. Do not fetch `owl:imports` automatically. Resolve definitions already present
   in selected inputs; report other imports as unloaded. An optional explicit
   local IRI-to-file mapping can be added later, without reasoning or recursive
   network retrieval.
6. Keep unsupported unions/equivalences/attributes identifiable in a limitations
   inventory by source IRI. Do not distribute union domains over separate UML
   relations: that would assert a misleading interpretation. Represent expression
   nodes in a later fidelity increment if needed.
7. Distinguish declared multiplicities from display defaults. Apply functional
   upper bounds together with applicable restrictions, and diagnose contradictory
   bounds. Never label a qualified restriction as a total bound unless justified.
8. Escape labels in DOT, SVG, HTML, and embedded JSON. Do not interpret annotation
   strings as markup, executable code, or image/URL directives.
9. Normal rendering reports omissions on stderr and in HTML; `--strict` fails on
   unsupported semantic mappings. Intentional view filters and excluded A-box
   instances are not errors. Do not make an empty graph look like a successful
   ontology visualization.
10. Diagnostics need a code, severity, source file/IRI where available, and reason.
    Parsing, file access, invalid configuration, and rendering failures return
    nonzero. Stage output before replacing an existing file.

## Implementation sequence and acceptance gates

### Phase 1: Prove the renderer and reduce the documentation confusion

Dependencies: none.

- Prototype the projection and DOT backend against the copied fixtures and the
  explicit six-module SGML selection.
- Add a pinned `@viz-js/viz` runtime dependency and verify its packaged assets,
  effective third-party licenses/notices, Node >=20 compatibility, and Windows
  execution. Its npm metadata did not state an engines constraint; runtime
  support must be tested rather than inferred.
- Exercise class boxes, stereotypes, both relation-end labels, generalizations,
  enumerations, powertype badges, and the three actual SGML generalization sets.
- Test separate module views and the 166-class overview. Inspect long labels,
  disconnected nodes, parallel relations, self-relations, and layout time.
- Correct the README's legacy/current Tonto distinction and add a clearly labeled
  standalone roadmap link. Do not claim rendering exists until this phase ships.

**Go/no-go:** SVGs render locally without external executables or network access;
the two-module and foundational views have readable labels and traceable edges;
generalization sets are explicit and unambiguous. If Graphviz cannot meet this
gate, stop and compare ELK + a small SVG drawer or an upstream published canvas
API. Do not quietly replace OntoUML with an unlabeled generic graph.

### Phase 2: Ship one-command rendering with diagnostics

Dependencies: successful Phase 1.

- Add the `render` command, `--format svg|html`, `--output`, and opt-in `--open`.
- Add visualization metadata/IRI identities and preserve the old JSON APIs.
- Surface mapper omissions and external named references; correct tightly coupled
  cardinality problems before representing bounds as authoritative.
- Produce self-contained HTML with a legend, provenance/IRI details, limitations
  inventory, pan/zoom/reset, and label search that centers/highlights a match.
- Keep SVG generation usable headlessly; do not require browser launch.

**Acceptance:** one command from a built checkout writes and opens the core HTML;
the diagram contains all 56 currently mapped core classes and 31 relations, plus
any explicitly supported fidelity additions. A missing or unsupported relationship
is accounted for rather than silently lost. Existing 15 mapper tests and
typecheck still pass; legacy JSON output remains compatible.

### Phase 3: Make the full SGML ontology navigable and repeatable

Dependencies: Phase 2 and IRI/provenance metadata.

- Add validated configuration and an SGML example with explicit modules/views.
- Load all selected modules before producing per-module views. Show boundary
  nodes without requiring other source repositories.
- Generate an HTML overview plus selectable precomputed module/core SVG views.
  Keep filtering semantic at generation time; do not merely hide arbitrary SVG
  paths in the browser.
- Explain why attributes, A-box instances, regex annotations, and unloaded
  imported definitions may not appear.

**Acceptance:** the six-module selection has all 166 currently mapped classes,
85 relations, 80 generalizations, and 3 sets accounted for. Any changes to those
baseline counts must be explained by a specific fidelity fix. The four unloaded
markup parents are visible as boundary references or individually diagnosed.
The overview is not the only way to inspect the ontology.

### Phase 4: Package and document a genuinely independent tool

Dependencies: Phases 2-3.

- Include WASM and HTML assets in the npm package; retain types and library exports.
- Add a package-preparation/build step if needed so a packed install contains
  compiled output. Document source checkout, tarball, and published installations
  separately.
- Add a package smoke check that installs the generated tarball into a temporary
  directory and renders bundled fixtures with no siblings or globally installed
  Tonto/Graphviz/Java.
- Add Windows and Linux CI coverage on the existing minimum Node version and a
  current supported Node LTS. Do not raise the minimum merely because optional
  Tonto tools require >=22.
- Rewrite the README around "create a picture" first, JSON/library usage second,
  optional interoperability last.

**Acceptance:** a clean package install plus one command yields usable HTML/SVG
with network disabled after dependency installation. No `file:../tonto`, Git
submodule, global tool lookup, or sibling fixture access is part of the tool.

### Later, only if needed

- Datatype attributes and explicit anonymous-expression/equivalence diagrams.
- Direct PlantUML text export.
- Current Tonto export validated against a pinned `tonto-language`, plus optional
  use of the published visualizer CLI or VS Code extensions.
- A public canvas API from upstream, which could replace the renderer adapter
  without changing Turtle loading or the CLI workflow.
- Watch mode, manual positions, and saved arrangements.

These are not blockers for a standalone, truthful asserted-axiom view.

## Verification strategy

- Reuse Vitest and the existing fixtures; copy only small, relevant SGML snippets
  for newly covered cases. CI must never read sibling repositories.
- Add focused cases for equal labels/different IRIs, input reorder stability in
  the diagram path, multi-file definitions, missing external parents, unions
  diagnosed rather than expanded, correct edge-end multiplicity placement,
  qualified-bound limitations, enumeration hierarchy losses, and unsafe labels.
- Test CLI failures: absent inputs, malformed TTL/config, unreadable input,
  unwritable output, renderer failure, empty model, and strict-mode omissions.
  Check that failures do not truncate an existing successful output.
- Validate actual SVG structure and endpoints, not just "a file exists." In HTML,
  verify `file:` opening, pan/zoom/reset, search selection, module switching,
  Unicode labels, and absence of network requests.
- Treat initial layout targets as budgets to measure: <5 seconds for the core
  fixture and <15 seconds for the six-module model after renderer initialization
  on the development machine. Record dimensions and inspect label/edge readability;
  time and nonempty SVG alone do not establish usability.
- Run the existing mapper suite and typecheck for compatibility, then the packed
  install smoke check for the no-sibling requirement.

Research baseline: `npm test` passed **15 tests** and `npm run typecheck` passed
on Node 24.14.1. The input-count experiments used current TypeScript source,
not only pre-existing build output. No new renderer was installed or executed;
visual quality, browser behavior, and Node 20 renderer compatibility remain Phase
1/2 verification work.

## Sources and reproducibility

- Local gufo-viz: [README](../README.md), [package manifest](../package.json),
  [parser](../src/parse.ts), [mapper](../src/map.ts),
  [tests](../test/map.test.ts).
- Local Tonto HEAD: `04652918a93961093f0142a09111fc86ea35bc39`;
  [README](../../tonto/README.md),
  [CLI implementation](../../tonto/packages/language/src/cli/index.ts),
  [legacy changes](../../tonto/docs/legacy-tonto-changes.md).
- Local SGML HEAD: `aa9dca667b1c85b82900bb1c30a44009e33b090e`;
  inputs inspected directly, especially
  [foundational](../../gufo-sgml/ontology/foundational.ttl),
  [normative/social](../../gufo-sgml/ontology/normative-social.ttl), and
  [integration gate](../../gufo-sgml/src/test/java/com/hiltonroscoe/gufo/sgml/IntegrationGateTest.java).
  Measurements describe the working files, not a claim that every checkout is
  identical to its HEAD.
- Tonto visualizer upstream HEAD at research time:
  `82f0a5c7e543b01934fefe2deb532c77ffec8b89`.
  [README](https://github.com/nemo-ufes/tonto-visualizer/blob/82f0a5c7e543b01934fefe2deb532c77ffec8b89/README.md),
  [view model](https://github.com/nemo-ufes/tonto-visualizer/blob/82f0a5c7e543b01934fefe2deb532c77ffec8b89/packages/view/src/model.ts),
  [canvas package](https://github.com/nemo-ufes/tonto-visualizer/blob/82f0a5c7e543b01934fefe2deb532c77ffec8b89/packages/canvas/package.json),
  [CLI](https://github.com/nemo-ufes/tonto-visualizer/blob/82f0a5c7e543b01934fefe2deb532c77ffec8b89/packages/cli/src/main.ts).
- Registry checks: `tonto-cli` 0.4.14; `tonto-language` 0.9.4;
  `@nemo-ufes/tonto-visualizer-cli` 0.3.5; `@viz-js/viz` 3.31.0.
  `gufo-viz`, `tonto-view`, and `tonto-canvas` returned E404.
- [Viz.js API](https://viz-js.com/api/): bundled Graphviz WebAssembly,
  `instance()` and `renderString(..., { format: "svg" })`.
- [PlantUML local installation](https://plantuml.com/starting):
  Java prerequisite and rendering alternatives.

Sibling links above are research references only. They must not become runtime,
build, package, or CI dependencies.
