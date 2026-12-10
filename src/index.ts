import { QuadStore, parseTurtleFile, parseTurtleText, mergeStores } from './parse.js';
import { mapToOntouml, type MapOptions } from './map.js';
import type { ProjectJSON } from './types.js';

export { QuadStore, parseTurtleFile, parseTurtleText, mergeStores } from './parse.js';
export { mapToOntouml } from './map.js';
export type { ProjectJSON, ClassJSON, RelationJSON, GeneralizationJSON, GeneralizationSetJSON, PropertyJSON, LiteralJSON, PackageJSON } from './types.js';
export type { MapOptions } from './map.js';
export { createDiagram, selectView } from './diagram.js';
export type { Diagram, DiagramNode, DiagramEdge, DiagramSet, Diagnostic, ClassSource } from './diagram.js';
export { annotateSources, COVERAGE_NS, CITATION_NS, CACHE_MISMATCH } from './source.js';
export type { SourceOptions } from './source.js';
export { renderSvg, renderDot, diagramToDot } from './render.js';
export { renderHtml } from './html.js';
export type { RenderedView } from './html.js';
export { parseEventB, loadEventB, leafMachines } from './eventb/parse.js';
export { translateMachine } from './eventb/classical.js';
export { parseProbDot } from './eventb/prob.js';
export { simulateDevelopment } from './eventb/simulate.js';
export { renderEventBHtml } from './eventb/html.js';
export type {
  Development,
  EventBComponent,
  EventBContext,
  EventBEvent,
  EventBMachine,
  LabeledFormula,
  Simulation,
  SimulationRun,
  SimulationState,
  SimulationTransition,
} from './eventb/types.js';

export interface TransformOptions extends MapOptions {
  /** Optional base IRI used when parsing Turtle. */
  baseIri?: string;
}

/** Load TTL file paths into a single merged quad store. */
export function loadStores(files: string[], baseIri?: string): QuadStore {
  return mergeStores(files.map((f) => parseTurtleFile(f, baseIri)));
}

/**
 * Transform one or more gUFO Turtle files (or a preloaded store) into an
 * OntoUML Project JSON suitable for `tonto-cli import`.
 */
export function transformGufoToOntouml(
  input: string[] | QuadStore,
  opts: TransformOptions,
): ProjectJSON {
  const store = Array.isArray(input) ? loadStores(input, opts.baseIri) : input;
  return mapToOntouml(store, opts);
}

/** Transform a Turtle text directly (useful for tests and REPLs). */
export function transformTurtleText(text: string, opts: TransformOptions): ProjectJSON {
  return mapToOntouml(parseTurtleText(text, opts.baseIri), opts);
}
