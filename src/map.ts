import { NamedNode } from 'n3';
import {
  QuadStore,
  Term,
  Pred,
  NS,
  isNamed,
  isBlank,
  isLiteral,
  isExternalIri,
  localName,
  readList,
} from './parse.js';
import { IdGenerator } from './ids.js';
import type {
  ProjectJSON,
  PackageJSON,
  ClassJSON,
  RelationJSON,
  GeneralizationJSON,
  GeneralizationSetJSON,
  PropertyJSON,
  LiteralJSON,
  ClassStereotype,
  RelationStereotype,
  RestrictedTo,
  Ref,
} from './types.js';

const GU = (s: string) => NS.gufo + s;

// gUFO type-taxonomy class -> OntoUML class stereotype (Kind refined separately).
// gufo:AbstractIndividualType is «abstract»: a class restricted to abstract
// individuals. Not «datatype» — Tonto will not draw a class that specializes a
// datatype — and not an endurant stereotype.
const TYPE_STEREOTYPE: Record<string, ClassStereotype> = {
  [GU('SubKind')]: 'subkind',
  [GU('Phase')]: 'phase',
  [GU('Role')]: 'role',
  [GU('Category')]: 'category',
  [GU('PhaseMixin')]: 'phaseMixin',
  [GU('RoleMixin')]: 'roleMixin',
  [GU('Mixin')]: 'mixin',
  [GU('EventType')]: 'event',
  [GU('SituationType')]: 'situation',
  [GU('AbstractIndividualType')]: 'abstract',
  [GU('Type')]: 'type',
};

// gUFO individual-taxonomy class -> OntoUML restrictedTo value.
// (gufo:Object is intentionally absent: 'object' is not a valid OntoUML
// restrictedTo enum value; a class specialized only to gufo:Object gets an
// empty restrictedTo, refined to 'kind' via KIND_REFINEMENT fallback.)
const INDIVIDUAL_RESTRICTED: Record<string, RestrictedTo> = {
  [GU('FunctionalComplex')]: 'functional-complex',
  [GU('Collection')]: 'collective',
  [GU('Quantity')]: 'quantity',
  [GU('Quality')]: 'quality',
  [GU('IntrinsicMode')]: 'intrinsic-mode',
  [GU('IntrinsicAspect')]: 'intrinsic-mode',
  [GU('ExtrinsicMode')]: 'extrinsic-mode',
  [GU('Relator')]: 'relator',
  [GU('ExtrinsicAspect')]: 'relator',
  [GU('Event')]: 'event',
  [GU('Situation')]: 'situation',
  [GU('AbstractIndividual')]: 'abstract',
};

// Specificity rank for individual-taxonomy classes (lower = more specific).
const INDIVIDUAL_RANK: Record<string, number> = {
  [GU('Quality')]: 1,
  [GU('IntrinsicMode')]: 2,
  [GU('ExtrinsicMode')]: 3,
  [GU('Relator')]: 4,
  [GU('FunctionalComplex')]: 5,
  [GU('Collection')]: 6,
  [GU('Quantity')]: 7,
  [GU('Object')]: 8,
  [GU('IntrinsicAspect')]: 9,
  [GU('ExtrinsicAspect')]: 10,
  [GU('Aspect')]: 11,
  [GU('Endurant')]: 12,
  [GU('Event')]: 13,
  [GU('Situation')]: 14,
  [GU('AbstractIndividual')]: 15,
  [GU('ConcreteIndividual')]: 16,
};

// gufo:Kind refined by restrictedTo -> stereotype. (abstract omitted: a Kind
// over an abstract individual becomes a plain class, not «datatype», to keep
// generalization valid in Tonto.)
const KIND_REFINEMENT: Record<string, ClassStereotype> = {
  'functional-complex': 'kind',
  collective: 'collective',
  quantity: 'quantity',
  quality: 'quality',
  'intrinsic-mode': 'mode',
  'extrinsic-mode': 'mode',
  relator: 'relator',
  event: 'event',
  situation: 'situation',
  type: 'type',
};

// gUFO relational object property -> OntoUML relation stereotype.
const RELATION_STEREOTYPE: Record<string, RelationStereotype> = {
  [GU('mediates')]: 'mediation',
  [GU('inheresIn')]: 'characterization',
  [GU('isComponentOf')]: 'componentOf',
  [GU('isCollectionMemberOf')]: 'memberOf',
  [GU('historicallyDependsOn')]: 'historicalDependence',
  [GU('externallyDependsOn')]: 'externalDependence',
  [GU('participatedIn')]: 'participation',
};

export interface MapOptions {
  packageName: string;
  projectName?: string;
}

interface ClassInfo {
  term: NamedNode;
  id: string;
  stereotype: ClassStereotype | null;
  restrictedTo: RestrictedTo[];
  isPowertype: boolean;
  order: string | null;
  literals: LiteralJSON[] | null;
  isEnumeration: boolean;
}

function nn(iri: string): NamedNode {
  return new NamedNode(iri);
}

function isDomainClass(t: Term): t is NamedNode {
  return isNamed(t) && !isExternalIri(t.value);
}

/** Transitive superclasses (rdfs:subClassOf) over named classes + blank restrictions. */
export function allSuperClasses(store: QuadStore, s: Term): Term[] {
  const out: Term[] = [];
  const seen = new Set<string>();
  const queue: Term[] = [...store.subClassOf(s)];
  while (queue.length) {
    const cur = queue.shift()!;
    const k = cur.termType + '|' + cur.value;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(cur);
    for (const p of store.subClassOf(cur)) queue.push(p);
  }
  return out;
}

/** Find the most specific gUFO individual-taxonomy superclass -> restrictedTo. */
function resolveRestrictedTo(store: QuadStore, cls: NamedNode): RestrictedTo[] {
  let best: { rank: number; value: RestrictedTo } | null = null;
  const candidates = [cls, ...allSuperClasses(store, cls)];
  for (const c of candidates) {
    if (!isNamed(c)) continue;
    const r = INDIVIDUAL_RESTRICTED[c.value];
    if (!r) continue;
    const rank = INDIVIDUAL_RANK[c.value] ?? 99;
    if (!best || rank < best.rank) best = { rank, value: r };
  }
  return best ? [best.value] : [];
}

/** The gUFO type-taxonomy class among a class's rdf:type values, if any. */
function typeTaxonomyType(store: QuadStore, cls: NamedNode): NamedNode | undefined {
  for (const t of store.types(cls)) {
    if (!isNamed(t)) continue;
    if (t.value === GU('Kind') || TYPE_STEREOTYPE[t.value]) return t;
  }
  return undefined;
}

/** True if an owl:oneOf class also participates in a class generalization or
 *  disjoint-union, which Tonto/OntoUML cannot represent as an enumeration
 *  (a DataType cannot be in a class generalization or genset). Such a class is
 *  emitted as a plain class instead, sacrificing literal display for a valid
 *  hierarchy. */
function isOneOfInHierarchy(store: QuadStore, cls: NamedNode): boolean {
  // has a domain superclass
  for (const sup of store.subClassOf(cls)) if (isDomainClass(sup)) return true;
  // is a general of a domain subclass
  for (const sub of store.subjects(Pred.subClassOf, cls)) if (isDomainClass(sub)) return true;
  // is a member of some domain class's owl:disjointUnionOf list
  for (const du of store.subjects(Pred.disjointUnionOf)) {
    if (!isNamed(du) || !isDomainClass(du)) continue;
    const members = readList(store, du);
    if (members.some((m) => isNamed(m) && m.value === cls.value)) return true;
  }
  return false;
}

function literalInt(v: Term): number | undefined {
  if (!isLiteral(v)) return undefined;
  const n = Number(v.value);
  return Number.isFinite(n) ? n : undefined;
}

/** Cardinality declared on `cls` for `prop` via owl:Restriction superclass axioms. */
function cardinalityFor(
  store: QuadStore,
  cls: NamedNode,
  prop: NamedNode,
): { min?: number; max?: number } | null {
  let min: number | undefined;
  let max: number | undefined;
  let exact: number | undefined;
  for (const sup of allSuperClasses(store, cls)) {
    if (!isBlank(sup)) continue;
    if (!store.isA(sup, Pred.restriction)) continue;
    const onProp = store.object(sup, Pred.onProperty);
    if (!onProp || !isNamed(onProp) || onProp.value !== prop.value) continue;
    const c = store.object(sup, Pred.cardinality);
    const qc = store.object(sup, Pred.qualifiedCardinality);
    const mn = store.object(sup, Pred.minCardinality);
    const mx = store.object(sup, Pred.maxCardinality);
    if (c) exact = literalInt(c);
    else if (qc) exact = literalInt(qc);
    if (mn) min = literalInt(mn);
    if (mx) max = literalInt(mx);
  }
  if (exact !== undefined) return { min: exact, max: exact };
  if (min !== undefined || max !== undefined) return { min, max };
  return null;
}

function formatCard(min: number | undefined, max: number | undefined): string {
  const lo = min ?? 0;
  const hi = max === undefined ? '*' : max;
  return `${lo}..${hi}`;
}

function ref(id: string): Ref {
  return { type: 'Class', id };
}

function makeEnd(ids: IdGenerator, card: string, targetId: string): PropertyJSON {
  return {
    stereotype: null,
    cardinality: card,
    propertyType: ref(targetId),
    subsettedProperties: null,
    redefinedProperties: null,
    aggregationKind: 'NONE',
    isDerived: false,
    isOrdered: false,
    isReadOnly: false,
    propertyAssignments: {},
    type: 'Property',
    id: ids.next(),
    name: null,
    description: null,
  };
}

export function resolveRelationStereotype(store: QuadStore, prop: NamedNode): RelationStereotype | null {
  const seen = new Set<string>();
  const queue: Term[] = [prop];
  while (queue.length) {
    const cur = queue.shift()!;
    const k = cur.termType + '|' + cur.value;
    if (seen.has(k)) continue;
    seen.add(k);
    if (isNamed(cur) && RELATION_STEREOTYPE[cur.value]) return RELATION_STEREOTYPE[cur.value];
    for (const sup of store.objects(cur, Pred.subPropertyOf)) queue.push(sup);
  }
  return null;
}

export function mapToOntouml(
  store: QuadStore, opts: MapOptions, provenance?: Map<string, string>,
): ProjectJSON {
  const ids = new IdGenerator();

  // --- Collect domain classes -------------------------------------------------
  const classTerms: NamedNode[] = [];
  const classSeen = new Set<string>();
  const addClass = (t: Term) => {
    if (!isDomainClass(t)) return;
    if (classSeen.has(t.value)) return;
    classSeen.add(t.value);
    classTerms.push(t as NamedNode);
  };
  for (const s of store.subjects(Pred.type, nn(Pred.class))) addClass(s);
  for (const s of store.subjects(Pred.oneOf)) addClass(s);
  for (const s of store.subjects(Pred.subClassOf)) addClass(s);
  for (const s of store.subjects(Pred.categorizes)) addClass(s);

  const classId = new Map<string, string>();
  for (const c of classTerms) {
    const id = ids.next();
    classId.set(c.value, id);
    provenance?.set(id, c.value);
  }

  // --- Class info -------------------------------------------------------------
  const classInfos = new Map<string, ClassInfo>();
  for (const c of classTerms) {
    const id = classId.get(c.value)!;
    const tt = typeTaxonomyType(store, c);
    const restricted = resolveRestrictedTo(store, c);
    const isPowertype = tt?.value === GU('Type') || store.has(c, Pred.categorizes);
    const order = isPowertype ? '2' : '1';
    const oneOf = store.object(c, Pred.oneOf);
    // Only leaf oneOfs become enumerations; oneOfs that also sit in a class
    // generalization or disjoint-union are emitted as plain classes.
    const isEnum = !!oneOf && !isOneOfInHierarchy(store, c);

    let stereotype: ClassStereotype | null;
    if (isPowertype && tt?.value === GU('Type')) {
      stereotype = 'type';
    } else if (isEnum) {
      stereotype = 'enumeration';
    } else if (tt?.value === GU('Kind')) {
      // A Kind over an abstract individual has no OntoUML class stereotype
      // (would be «datatype», which Tonto forbids in generalizations).
      const r = restricted[0];
      stereotype = r === 'abstract' ? null : (KIND_REFINEMENT[r ?? ''] ?? 'kind');
    } else if (tt && TYPE_STEREOTYPE[tt.value]) {
      stereotype = TYPE_STEREOTYPE[tt.value];
    } else {
      stereotype = null;
    }

    let literals: LiteralJSON[] | null = null;
    if (isEnum && oneOf) {
      const members = readList(store, oneOf);
      literals = members.map((m) => {
        const name = isNamed(m) ? localName(m.value) : m.value;
        return {
          propertyAssignments: {},
          type: 'Literal',
          id: ids.next(),
          name,
          description: null,
        };
      });
    }

    const restrictedTo: RestrictedTo[] = isPowertype
      ? ['type']
      : isEnum
        ? ['abstract']
        : restricted;

    classInfos.set(c.value, {
      term: c,
      id,
      stereotype,
      restrictedTo,
      isPowertype,
      order,
      literals,
      isEnumeration: isEnum,
    });
  }

  // --- Classes JSON -----------------------------------------------------------
  const classes: ClassJSON[] = classTerms.map((c) => {
    const info = classInfos.get(c.value)!;
    const name = store.label(c) ?? localName(c.value);
    return {
      stereotype: info.stereotype,
      restrictedTo: info.restrictedTo,
      properties: null,
      literals: info.literals,
      isAbstract: false,
      isDerived: false,
      isExtensional: false,
      isPowertype: info.isPowertype,
      order: info.order,
      propertyAssignments: { __tontoName: name },
      type: 'Class',
      id: info.id,
      name,
      description: null,
    };
  });

  // --- Generalizations --------------------------------------------------------
  const genId = new Map<string, string>();
  const generalizations: GeneralizationJSON[] = [];
  for (const c of classTerms) {
    const specificsId = classId.get(c.value)!;
    for (const sup of store.subClassOf(c)) {
      if (!isDomainClass(sup)) continue;
      const genKey = sup.value + '>' + c.value;
      if (genId.has(genKey)) continue;
      const generalId = classId.get(sup.value);
      if (!generalId) continue;
      const gid = ids.next();
      genId.set(genKey, gid);
      generalizations.push({
        general: ref(generalId),
        specific: ref(specificsId),
        propertyAssignments: {},
        type: 'Generalization',
        id: gid,
        name: null,
        description: null,
      });
    }
  }

  // --- Relations --------------------------------------------------------------
  const relations: RelationJSON[] = [];
  for (const p of store.subjects(Pred.type, nn(Pred.objectProperty))) {
    if (!isDomainClass(p)) continue;
    const dom = store.object(p, Pred.domain);
    const rng = store.object(p, Pred.range);
    if (!dom || !rng || !isDomainClass(dom) || !isDomainClass(rng)) continue;
    const domId = classId.get(dom.value);
    const rngId = classId.get(rng.value);
    if (!domId || !rngId) continue;

    const functional = store.isA(p, Pred.functionalProperty);
    const card = cardinalityFor(store, dom as NamedNode, p as NamedNode);
    let rangeCard: string;
    if (card) {
      rangeCard = formatCard(card.min, card.max);
    } else if (functional) {
      rangeCard = '0..1';
    } else {
      rangeCard = '0..*';
    }

    const stereo = resolveRelationStereotype(store, p as NamedNode);
    const name = store.label(p) ?? localName(p.value);
    relations.push({
      stereotype: stereo,
      properties: [makeEnd(ids, '0..*', domId), makeEnd(ids, rangeCard, rngId)],
      isAbstract: false,
      isDerived: false,
      propertyAssignments: {},
      type: 'Relation',
      id: ids.next(),
      name,
      description: null,
    });
    provenance?.set(relations[relations.length - 1].id, p.value);
  }

  // --- Generalization sets ----------------------------------------------------
  const generalizationSets: GeneralizationSetJSON[] = [];

  // (a) owl:disjointUnionOf ( general, [specifics...] ) -> disjoint complete
  for (const c of classTerms) {
    const du = store.object(c, Pred.disjointUnionOf);
    if (!du) continue;
    const generalId = classId.get(c.value);
    if (!generalId) continue;
    const specifics = readList(store, du).filter(isDomainClass);
    const gens: Ref[] = [];
    for (const sp of specifics) {
      const key = c.value + '>' + sp.value;
      let gid = genId.get(key);
      if (!gid) {
        gid = ids.next();
        genId.set(key, gid);
        const spId = classId.get(sp.value);
        if (!spId) continue;
        generalizations.push({
          general: ref(generalId),
          specific: ref(spId),
          propertyAssignments: {},
          type: 'Generalization',
          id: gid,
          name: null,
          description: null,
        });
      }
      gens.push({ type: 'Generalization', id: gid });
    }
    generalizationSets.push({
      isDisjoint: true,
      isComplete: true,
      categorizer: null,
      generalizations: gens,
      propertyAssignments: {},
      type: 'GeneralizationSet',
      id: ids.next(),
      name: null,
      description: null,
    });
    provenance?.set(generalizationSets[generalizationSets.length - 1].id, c.value);
  }

  // (b) gufo:partitions base -> disjoint complete over subclasses of base
  for (const pt of store.subjects(Pred.partitions)) {
    if (!isDomainClass(pt)) continue;
    const base = store.object(pt, Pred.partitions);
    if (!base || !isNamed(base)) continue;
    const generalId = classId.get(base.value);
    if (!generalId) continue;
    const specifics = classTerms.filter(
      (c) => store.subClassOf(c).some((s) => isNamed(s) && s.value === base.value),
    );
    const gens: Ref[] = [];
    for (const sp of specifics) {
      const key = base.value + '>' + sp.value;
      const gid = genId.get(key);
      if (gid) gens.push({ type: 'Generalization', id: gid });
    }
    if (gens.length === 0) continue;
    generalizationSets.push({
      isDisjoint: true,
      isComplete: true,
      categorizer: ref(classId.get(pt.value)!),
      generalizations: gens,
      propertyAssignments: {},
      type: 'GeneralizationSet',
      id: ids.next(),
      name: store.label(pt) ?? localName(pt.value),
      description: null,
    });
    provenance?.set(generalizationSets[generalizationSets.length - 1].id, pt.value);
  }

  // --- Assemble package -------------------------------------------------------
  const sortBy = <T, V>(arr: T[], key: (t: T) => V) =>
    arr.slice().sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));

  const contents = [
    ...sortBy(classes, (c) => c.name ?? c.id),
    ...sortBy(relations, (r) => r.name ?? r.id),
    ...generalizations,
    ...generalizationSets,
  ];

  const pkg: PackageJSON = {
    contents,
    propertyAssignments: { __tontoImports: [] },
    type: 'Package',
    id: ids.next(),
    name: opts.packageName,
    description: null,
  };

  const projectName = opts.projectName ?? opts.packageName;
  return {
    model: {
      contents: [pkg],
      propertyAssignments: {},
      type: 'Package',
      id: ids.next(),
      name: projectName,
      description: null,
    },
    diagrams: null,
    type: 'Project',
    id: ids.next(),
    name: projectName,
    description: null,
  };
}
