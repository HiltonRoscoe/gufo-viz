import { readFileSync } from 'node:fs';
import { Parser, NamedNode, BlankNode, Literal } from 'n3';

export const NS = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  gufo: 'http://purl.org/nemo/gufo#',
  co: 'http://purl.org/co/',
  skos: 'http://www.w3.org/2004/02/skos/core#',
  dct: 'http://purl.org/dc/terms/',
  dc: 'http://purl.org/dc/elements/1.1/',
  foaf: 'http://xmlns.com/foaf/0.1/',
  time: 'http://www.w3.org/2006/time#',
  vann: 'http://purl.org/vocab/vann/',
} as const;

const EXTERNAL_NS = Object.values(NS);

export type Term = NamedNode | BlankNode | Literal;

const P = {
  type: NS.rdf + 'type',
  subClassOf: NS.rdfs + 'subClassOf',
  subPropertyOf: NS.rdfs + 'subPropertyOf',
  domain: NS.rdfs + 'domain',
  range: NS.rdfs + 'range',
  label: NS.rdfs + 'label',
  oneOf: NS.owl + 'oneOf',
  first: NS.rdf + 'first',
  rest: NS.rdf + 'rest',
  nil: NS.rdf + 'nil',
  restriction: NS.owl + 'Restriction',
  onProperty: NS.owl + 'onProperty',
  cardinality: NS.owl + 'cardinality',
  minCardinality: NS.owl + 'minCardinality',
  maxCardinality: NS.owl + 'maxCardinality',
  qualifiedCardinality: NS.owl + 'qualifiedCardinality',
  minQualifiedCardinality: NS.owl + 'minQualifiedCardinality',
  maxQualifiedCardinality: NS.owl + 'maxQualifiedCardinality',
  onClass: NS.owl + 'onClass',
  allValuesFrom: NS.owl + 'allValuesFrom',
  someValuesFrom: NS.owl + 'someValuesFrom',
  functionalProperty: NS.owl + 'FunctionalProperty',
  objectProperty: NS.owl + 'ObjectProperty',
  datatypeProperty: NS.owl + 'DatatypeProperty',
  namedIndividual: NS.owl + 'NamedIndividual',
  class: NS.owl + 'Class',
  disjointWith: NS.owl + 'disjointWith',
  unionOf: NS.owl + 'unionOf',
  disjointUnionOf: NS.owl + 'disjointUnionOf',
  categorizes: NS.gufo + 'categorizes',
  partitions: NS.gufo + 'partitions',
  imports: NS.owl + 'imports',
  ontology: NS.owl + 'Ontology',
  equivalentClass: NS.owl + 'equivalentClass',
} as const;

export interface Quad {
  subject: Term;
  predicate: NamedNode;
  object: Term;
  source?: string;
}

interface SubjectIndex {
  subject: Term;
  preds: Map<string, Term[]>;
  sources: Set<string>;
}

export class QuadStore {
  private quads: Quad[] = [];
  private bySubject = new Map<string, SubjectIndex>();

  constructor(quads: Quad[] = []) {
    for (const q of quads) this.add(q);
  }

  private key(t: Term): string {
    return t.termType + '|' + t.value;
  }

  add(q: Quad): void {
    this.quads.push(q);
    const sk = this.key(q.subject);
    let entry = this.bySubject.get(sk);
    if (!entry) {
      entry = { subject: q.subject, preds: new Map(), sources: new Set() };
      this.bySubject.set(sk, entry);
    }
    if (q.source) entry.sources.add(q.source);
    const arr = entry.preds.get(q.predicate.value);
    if (arr) arr.push(q.object);
    else entry.preds.set(q.predicate.value, [q.object]);
  }

  all(): Quad[] {
    return this.quads;
  }

  sources(s: Term): string[] {
    return [...(this.bySubject.get(this.key(s))?.sources ?? [])].sort();
  }

  objects(s: Term, p: string): Term[] {
    return this.bySubject.get(this.key(s))?.preds.get(p) ?? [];
  }

  object(s: Term, p: string): Term | undefined {
    return this.bySubject.get(this.key(s))?.preds.get(p)?.[0];
  }

  /** Subjects that have predicate p (optionally with object o). */
  subjects(p: string, o?: Term): Term[] {
    const res: Term[] = [];
    for (const entry of this.bySubject.values()) {
      const objs = entry.preds.get(p);
      if (!objs) continue;
      if (o && !objs.some((ob) => this.key(ob) === this.key(o))) continue;
      res.push(entry.subject);
    }
    return res;
  }

  has(s: Term, p: string, o?: Term): boolean {
    const objs = this.bySubject.get(this.key(s))?.preds.get(p);
    if (!objs) return false;
    if (!o) return objs.length > 0;
    return objs.some((ob) => this.key(ob) === this.key(o));
  }

  isA(s: Term, type: string): boolean {
    return this.has(s, P.type, new NamedNode(type));
  }

  types(s: Term): Term[] {
    return this.objects(s, P.type).filter((t) => t.termType === 'NamedNode');
  }

  subClassOf(s: Term): Term[] {
    return this.objects(s, P.subClassOf);
  }

  label(s: Term): string | undefined {
    const labels = this.objects(s, P.label).filter(
      (t): t is Literal => t.termType === 'Literal',
    );
    if (labels.length === 0) return undefined;
    const en = labels.find((l) => l.language === 'en');
    return (en ?? labels[0]).value;
  }
}

export const Pred = P;

export function isNamed(t: Term): t is NamedNode {
  return t.termType === 'NamedNode';
}

export function isBlank(t: Term): t is BlankNode {
  return t.termType === 'BlankNode';
}

export function isLiteral(t: Term): t is Literal {
  return t.termType === 'Literal';
}

/** True if an IRI belongs to a foundational/external ontology namespace. */
export function isExternalIri(iri: string): boolean {
  return EXTERNAL_NS.some((ns) => iri.startsWith(ns));
}

/** Local name (after last # or /). */
export function localName(iri: string): string {
  const i = iri.lastIndexOf('#');
  if (i >= 0) return iri.slice(i + 1);
  const j = iri.lastIndexOf('/');
  if (j >= 0) return iri.slice(j + 1);
  return iri;
}

/** Read an rdf:List (collection) starting at head, returning its members. */
export function readList(store: QuadStore, head: Term): Term[] {
  const out: Term[] = [];
  let cur: Term | undefined = head;
  const guard = new Set<string>();
  while (cur && isBlank(cur) && !guard.has(cur.value)) {
    guard.add(cur.value);
    const first = store.object(cur, Pred.first);
    if (first) out.push(first);
    cur = store.object(cur, Pred.rest);
    if (cur && isNamed(cur) && cur.value === Pred.nil) break;
  }
  return out;
}

export function parseTurtleText(text: string, baseIri?: string, source?: string): QuadStore {
  const parser = new Parser({ baseIRI: baseIri });
  const quads: Quad[] = [];
  for (const q of parser.parse(text)) {
    quads.push({
      subject: q.subject as Term,
      predicate: q.predicate as NamedNode,
      object: q.object as Term,
      source,
    });
  }
  return new QuadStore(quads);
}

export function parseTurtleFile(path: string, baseIri?: string): QuadStore {
  return parseTurtleText(readFileSync(path, 'utf8'), baseIri, path);
}

/** Merge multiple stores (e.g. several module files) into one. */
export function mergeStores(stores: QuadStore[]): QuadStore {
  const merged = new QuadStore();
  for (const st of stores) {
    for (const q of st.all()) merged.add(q);
  }
  return merged;
}
