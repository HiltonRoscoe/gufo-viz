import { createHash } from 'node:crypto';
import { NamedNode } from 'n3';
import { allSuperClasses, mapToOntouml, resolveRelationStereotype } from './map.js';
import { isBlank, isExternalIri, isLiteral, isNamed, localName, NS, Pred, QuadStore, readList } from './parse.js';
import type { Term } from './parse.js';

export interface Diagnostic {
  code: string;
  severity: 'warning' | 'error';
  iri: string;
  files: string[];
  message: string;
}

export interface ClassSource {
  clauseNumber: string;
  locator?: string;
  digest?: string;
  cachePath?: string;
  canonicalUrl?: string;
  section?: string;
  note?: string;
}

export interface DiagramNode {
  id: string;
  iri: string;
  name: string;
  stereotype: string | null;
  restrictedTo: string[];
  literals: string[];
  isPowertype: boolean;
  files: string[];
  external: boolean;
  unavailable: boolean;
  /** Clause join for the details panel. Absent on relations, whose `source` is a node id. */
  clause?: ClassSource;
}

export interface Cardinality {
  value: string;
  declared: boolean;
}

export interface DiagramEdge {
  id: string;
  iri: string;
  kind: 'generalization' | 'relation' | 'categorization';
  source: string;
  target: string;
  name: string;
  stereotype: string | null;
  files: string[];
  sourceCardinality: Cardinality;
  targetCardinality: Cardinality;
}

export interface DiagramSet {
  id: string;
  iri: string;
  name: string;
  general: string;
  specifics: string[];
  categorizers: string[];
  disjoint: boolean;
  complete: boolean;
  files: string[];
}

export interface Diagram {
  title: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  gensets: DiagramSet[];
  diagnostics: Diagnostic[];
}

export function diagramId(kind: string, ...parts: string[]): string {
  return `${kind}_${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24)}`;
}

const unset = (): Cardinality => ({ value: '0..*', declared: false });
const nn = (iri: string) => new NamedNode(iri);
const uniqueTerms = (terms: Term[]) => [...new Map(terms.map(t => [t.termType + t.value, t])).values()];

export function createDiagram(store: QuadStore, title = 'Ontology'): Diagram {
  const metadata = new Map<string, string>();
  const project = mapToOntouml(store, { packageName: title }, metadata);
  const contents = project.model.contents.flatMap(p => p.type === 'Package' ? p.contents : []);
  const nodes = new Map<string, DiagramNode>();
  const edges = new Map<string, DiagramEdge>();
  const diagnostics: Diagnostic[] = [];
  const warn = (code: string, term: Term, message: string, severity: Diagnostic['severity'] = 'warning') => {
    diagnostics.push({ code, severity, iri: term.value, files: store.sources(term), message });
  };
  for (const c of contents) {
    if (c.type !== 'Class') continue;
    const iri = metadata.get(c.id)!;
    nodes.set(iri, {
      id: diagramId('class', iri), iri, name: c.name ?? localName(iri),
      stereotype: c.stereotype, restrictedTo: c.restrictedTo,
      literals: (c.literals ?? []).map(l => l.name ?? ''),
      isPowertype: c.isPowertype, files: store.sources(nn(iri)),
      external: false, unavailable: false,
    });
    if (store.has(nn(iri), Pred.oneOf) && !c.literals) {
      warn('enumeration-hierarchy', nn(iri), 'oneOf literals are not shown because this class participates in a hierarchy.');
    }
  }
  // No domain class is a successful empty render. Callers draw nothing.
  if (nodes.size === 0) return { title, nodes: [], edges: [], gensets: [], diagnostics: [] };

  const ensureNode = (term: NamedNode): DiagramNode => {
    const existing = nodes.get(term.value);
    if (existing) return existing;
    const unavailable = !store.isA(term, Pred.class) && !store.has(term, Pred.subClassOf) && !store.has(term, Pred.oneOf);
    const node: DiagramNode = {
      id: diagramId('class', term.value), iri: term.value,
      name: store.label(term) ?? localName(term.value), stereotype: null,
      restrictedTo: [], literals: [], isPowertype: false,
      files: store.sources(term), external: true, unavailable,
    };
    nodes.set(term.value, node);
    if (unavailable) warn('unloaded-class', term, 'Referenced class has no definition in the loaded inputs; shown as a boundary stub.');
    return node;
  };

  const addEdge = (kind: DiagramEdge['kind'], term: NamedNode, source: NamedNode, target: NamedNode) => {
    const from = ensureNode(source);
    const to = ensureNode(target);
    const id = diagramId(kind, term.value, source.value, target.value);
    const edge: DiagramEdge = {
      id, iri: term.value, kind, source: from.id, target: to.id,
      name: kind === 'relation' ? (store.label(term) ?? localName(term.value)) : '',
      stereotype: kind === 'relation' ? resolveRelationStereotype(store, term) : null,
      files: store.sources(term), sourceCardinality: unset(), targetCardinality: unset(),
    };
    edges.set(id, edge);
    return edge;
  };

  const domainIris = new Set(nodes.keys());
  for (const iri of domainIris) {
    const term = nn(iri);
    for (const parent of uniqueTerms(store.subClassOf(term))) {
      if (isNamed(parent) && !parent.value.startsWith(NS.gufo) && parent.value !== NS.owl + 'Thing') {
        addEdge('generalization', term, term, parent);
      } else if (isBlank(parent) && !store.isA(parent, Pred.restriction)) {
        warn('anonymous-superclass', term, 'Anonymous superclass expression is not drawn.');
      }
    }
    for (const base of uniqueTerms(store.objects(term, Pred.categorizes))) {
      if (isNamed(base)) addEdge('categorization', term, term, base);
      else warn('unsupported-categorization', term, 'Anonymous categorization target is not drawn.');
    }
  }

  const processedRestrictions = new Set<string>();
  const cardinality = (cls: NamedNode, prop: NamedNode): Cardinality => {
    let min = 0;
    let max = store.isA(prop, Pred.functionalProperty) ? 1 : Infinity;
    let declared = max !== Infinity;
    let invalid = false;
    for (const restriction of allSuperClasses(store, cls)) {
      if (!isBlank(restriction) || !store.isA(restriction, Pred.restriction)) continue;
      if (!store.has(restriction, Pred.onProperty, prop)) continue;
      processedRestrictions.add(restriction.value);
      if ([Pred.qualifiedCardinality, Pred.minQualifiedCardinality, Pred.maxQualifiedCardinality]
        .some(p => store.has(restriction, p))) {
        warn('qualified-cardinality', cls, `Qualified bounds on ${prop.value} are not displayed as total multiplicities.`);
      }
      if (store.has(restriction, Pred.someValuesFrom) || store.has(restriction, Pred.allValuesFrom)) {
        warn('value-restriction', cls, `Value restriction on ${prop.value} is not drawn.`);
      }
      const supportedPredicates: string[] = [
        Pred.type, Pred.onProperty, Pred.cardinality, Pred.minCardinality, Pred.maxCardinality,
        Pred.qualifiedCardinality, Pred.minQualifiedCardinality, Pred.maxQualifiedCardinality,
        Pred.onClass, Pred.someValuesFrom, Pred.allValuesFrom,
      ];
      if (store.all().some(q => q.subject.termType === 'BlankNode' && q.subject.value === restriction.value
        && !supportedPredicates.includes(q.predicate.value))) {
        warn('unsupported-restriction', cls, `Additional restriction axioms on ${prop.value} are not drawn.`);
      }
      for (const predicate of [Pred.cardinality, Pred.minCardinality, Pred.maxCardinality]) {
        for (const value of store.objects(restriction, predicate)) {
          const n = isLiteral(value) && /^\+?\d+$/.test(value.value) ? Number(value.value) : NaN;
          if (!Number.isSafeInteger(n) || n < 0) {
            invalid = true;
            warn('invalid-cardinality', cls, `Invalid bound on ${prop.value}: ${value.value}.`, 'error');
            continue;
          }
          declared = true;
          if (predicate !== Pred.maxCardinality) min = Math.max(min, n);
          if (predicate !== Pred.minCardinality) max = Math.min(max, n);
        }
      }
    }
    if (min > max) {
      invalid = true;
      warn('contradictory-cardinality', cls, `Incompatible bounds on ${prop.value}: minimum ${min}, maximum ${max}.`, 'error');
    }
    return { value: invalid ? '?' : `${min}..${max === Infinity ? '*' : max}`, declared };
  };

  for (const prop of store.subjects(Pred.type, nn(Pred.objectProperty)).filter(isNamed)) {
    if (isExternalIri(prop.value)) continue;
    const domains = uniqueTerms(store.objects(prop, Pred.domain));
    const ranges = uniqueTerms(store.objects(prop, Pred.range));
    if (domains.length !== 1 || ranges.length !== 1 || !isNamed(domains[0]) || !isNamed(ranges[0])) {
      warn('unsupported-endpoint', prop, 'Relation requires exactly one named domain and range; missing/multiple/anonymous endpoints are not expanded.');
      continue;
    }
    const edge = addEdge('relation', prop, domains[0], ranges[0]);
    edge.targetCardinality = cardinality(domains[0], prop);
  }

  const gensets: DiagramSet[] = [];
  for (const g of contents) {
    if (g.type !== 'GeneralizationSet') continue;
    const iri = metadata.get(g.id)!;
    const term = nn(iri);
    const partition = store.object(term, Pred.partitions);
    const general = partition && isNamed(partition) ? partition : term;
    const list = store.object(term, Pred.disjointUnionOf);
    const specifics = list ? readList(store, list).filter(isNamed)
      : store.subjects(Pred.subClassOf, general).filter(isNamed);
    if (specifics.length === 0) {
      warn('empty-generalization-set', term, 'Generalization set has no named members.');
      continue;
    }
    const from = ensureNode(general);
    for (const member of specifics) addEdge('generalization', member, member, general);
    const memberIds = [...new Set(specifics.map(s => ensureNode(s).id))].sort();
    const categorizer = partition ? [ensureNode(term).id] : [];
    gensets.push({
      id: diagramId('genset', iri, general.value, ...memberIds), iri,
      name: g.name ?? `${from.name} partition`, general: from.id,
      specifics: memberIds, categorizers: categorizer,
      disjoint: g.isDisjoint, complete: g.isComplete, files: store.sources(term),
    });
  }

  const loadedOntologies = new Set(store.subjects(Pred.type, nn(Pred.ontology)).map(t => t.value));
  for (const term of store.subjects(Pred.imports)) {
    for (const imported of uniqueTerms(store.objects(term, Pred.imports))) {
      if (!loadedOntologies.has(imported.value)) {
        warn('unloaded-import', term, `Import ${imported.value} was not loaded. Imports are never fetched automatically.`);
      }
    }
  }
  for (const term of store.subjects(Pred.equivalentClass)) {
    if (isNamed(term) && !isExternalIri(term.value)) warn('equivalent-class', term, 'Equivalent-class axiom is not drawn.');
  }
  for (const term of store.subjects(Pred.type, nn(Pred.datatypeProperty))) {
    if (isNamed(term) && !isExternalIri(term.value)) warn('datatype-property', term, 'Datatype property is not displayed as an attribute.');
  }
  // Restrictions without a renderable property also need a visible accounting.
  for (const iri of domainIris) {
    const term = nn(iri);
    for (const restriction of allSuperClasses(store, term)) {
      if (!isBlank(restriction) || !store.isA(restriction, Pred.restriction)) continue;
      const prop = store.object(restriction, Pred.onProperty);
      if (!processedRestrictions.has(restriction.value)) {
        warn('unmapped-restriction', term, `Restriction on ${prop?.value ?? '(missing onProperty)'} is not drawn.`);
      }
    }
  }
  const dedup = new Map(diagnostics.map(d => [JSON.stringify(d), d]));
  return {
    title, nodes: [...nodes.values()].sort((a, b) => a.iri.localeCompare(b.iri)),
    edges: [...edges.values()].sort((a, b) => a.id.localeCompare(b.id)),
    gensets: gensets.sort((a, b) => a.id.localeCompare(b.id)),
    diagnostics: [...dedup.values()].sort((a, b) => a.iri.localeCompare(b.iri) || a.code.localeCompare(b.code)),
  };
}

export function selectView(diagram: Diagram, files: string[]): Diagram | null {
  const selected = new Set(files);
  const owns = (sources: string[]) => sources.some(file => selected.has(file));
  const primary = new Set(diagram.nodes.filter(n => owns(n.files)).map(n => n.id));
  const edges = diagram.edges.filter(e => owns(e.files) || primary.has(e.source) || primary.has(e.target));
  const gensets = diagram.gensets.filter(g => owns(g.files) || primary.has(g.general) || g.specifics.some(s => primary.has(s)));
  const included = new Set(primary);
  for (const edge of edges) { included.add(edge.source); included.add(edge.target); }
  for (const set of gensets) {
    for (const id of [set.general, ...set.specifics, ...set.categorizers]) included.add(id);
  }
  // A view that defines no domain class is skipped. It does not fail the render.
  if (primary.size === 0) return null;
  return {
    ...diagram,
    nodes: diagram.nodes.filter(n => included.has(n.id)).map(n => ({ ...n, external: n.external || !primary.has(n.id) })),
    edges, gensets,
    diagnostics: diagram.diagnostics.filter(d => owns(d.files) || diagram.nodes.some(n => included.has(n.id) && n.iri === d.iri)),
  };
}
