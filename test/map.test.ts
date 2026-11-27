import { describe, it, expect } from 'vitest';
import { transformGufoToOntouml, transformTurtleText } from '../src/index.js';
import type { ClassJSON, RelationJSON, GeneralizationJSON } from '../src/types.js';

const FIX = (f: string) => `test/fixtures/${f}`;

function load(files: string[]) {
  return transformGufoToOntouml(files, { packageName: 'test', projectName: 'test' });
}

function classes(project: ReturnType<typeof load>): Map<string, ClassJSON> {
  const m = new Map<string, ClassJSON>();
  for (const p of project.model.contents) {
    if (p.type === 'Package') {
      for (const e of p.contents) {
        if (e.type === 'Class') m.set(e.name ?? '', e);
      }
    }
  }
  return m;
}

function relations(project: ReturnType<typeof load>): Map<string, RelationJSON> {
  const m = new Map<string, RelationJSON>();
  for (const p of project.model.contents) {
    if (p.type === 'Package') {
      for (const e of p.contents) {
        if (e.type === 'Relation') m.set(e.name ?? '', e);
      }
    }
  }
  return m;
}

function generalizations(project: ReturnType<typeof load>): GeneralizationJSON[] {
  const out: GeneralizationJSON[] = [];
  for (const p of project.model.contents) {
    if (p.type === 'Package') {
      for (const e of p.contents) if (e.type === 'Generalization') out.push(e);
    }
  }
  return out;
}

describe('foundational.ttl mapping', () => {
  const project = load([FIX('foundational.ttl')]);
  const cls = classes(project);

  it('maps a gufo:Kind over FunctionalComplex to «kind»/functional-complex', () => {
    const doc = cls.get('Document');
    expect(doc).toBeDefined();
    expect(doc!.stereotype).toBe('kind');
    expect(doc!.restrictedTo).toEqual(['functional-complex']);
    expect(doc!.isPowertype).toBe(false);
    expect(doc!.order).toBe('1');
  });

  it('maps a gufo:SubKind inheriting restrictedTo from its parent', () => {
    const sgmlDoc = cls.get('SGML Document');
    expect(sgmlDoc).toBeDefined();
    expect(sgmlDoc!.stereotype).toBe('subkind');
    expect(sgmlDoc!.restrictedTo).toEqual(['functional-complex']);
  });

  it('maps a gufo:Kind over IntrinsicAspect to «mode»/intrinsic-mode', () => {
    const attr = cls.get('Attribute');
    expect(attr).toBeDefined();
    expect(attr!.stereotype).toBe('mode');
    expect(attr!.restrictedTo).toEqual(['intrinsic-mode']);
  });

  it('maps a gufo:SituationType to «situation»/situation', () => {
    const conf = cls.get('Conformance');
    expect(conf).toBeDefined();
    expect(conf!.stereotype).toBe('situation');
    expect(conf!.restrictedTo).toEqual(['situation']);
  });

  it('maps a gufo:EventType to «event»/event', () => {
    const parse = cls.get('SGML Parse');
    expect(parse).toBeDefined();
    expect(parse!.stereotype).toBe('event');
    expect(parse!.restrictedTo).toEqual(['event']);
  });

  it('maps a gufo:AbstractIndividualType to «abstract»/abstract', () => {
    const cm = cls.get('Content Model');
    expect(cm).toBeDefined();
    expect(cm!.stereotype).toBe('abstract'); // not «datatype»: would break generalization in Tonto
    expect(cm!.restrictedTo).toEqual(['abstract']);
  });

  it('detects the gufo:categorizes powertype pattern', () => {
    const dt = cls.get('Document Type');
    const et = cls.get('Element Type');
    expect(dt).toBeDefined();
    expect(dt!.stereotype).toBe('type');
    expect(dt!.restrictedTo).toEqual(['type']);
    expect(dt!.isPowertype).toBe(true);
    expect(dt!.order).toBe('2');
    expect(et!.isPowertype).toBe(true);
  });

  it('emits generalizations for domain subClassOf', () => {
    const gens = generalizations(project);
    const pairs = gens.map((g) => [g.general.id, g.specific.id]);
    expect(gens.length).toBe(2); // SGMLDocument->Document, SGMLDeclaration->MarkupDeclaration
    expect(pairs.length).toBe(2);
  });
});

describe('declarative-core.ttl mapping', () => {
  const project = load([FIX('declarative-core.ttl')]);
  const cls = classes(project);

  it('maps an owl:oneOf class to «enumeration» with literals', () => {
    const connector = cls.get('Connector');
    expect(connector).toBeDefined();
    expect(connector!.stereotype).toBe('enumeration');
    expect(connector!.restrictedTo).toEqual(['abstract']);
    expect(connector!.literals).toBeDefined();
    const names = connector!.literals!.map((l) => l.name);
    expect(names.sort()).toEqual(['andConnector', 'orConnector', 'seqConnector']);
  });

  it('maps a gufo:AbstractIndividualType to «abstract», restricted to abstract', () => {
    const ct = cls.get('Content Token');
    expect(ct).toBeDefined();
    expect(ct!.stereotype).toBe('abstract');
    expect(ct!.restrictedTo).toEqual(['abstract']);
  });

  it('maps a plain owl:Class (no gufo type) to null stereotype, inheriting restrictedTo', () => {
    const pct = cls.get('Primitive Content Token');
    expect(pct).toBeDefined();
    expect(pct!.stereotype).toBeNull();
    expect(pct!.restrictedTo).toEqual(['abstract']); // inherited from ContentToken->gufo:AbstractIndividual
  });

  it('emits relations for object properties with domain and range', () => {
    const rels = relations(project);
    const hasConnector = rels.get('has connector');
    expect(hasConnector).toBeDefined();
    expect(hasConnector!.properties).toHaveLength(2);
    // functional property -> range end 0..1
    const rangeEnd = hasConnector!.properties[1];
    expect(rangeEnd.cardinality).toBe('0..1');
  });
});

describe('multi-module merge', () => {
  const project = load([FIX('foundational.ttl'), FIX('declarative-core.ttl')]);
  const cls = classes(project);

  it('includes classes from both modules', () => {
    expect(cls.get('Document')).toBeDefined();
    expect(cls.get('Model Group')).toBeDefined();
  });
});

describe('conflicted oneOf (enumeration that also sits in a hierarchy)', () => {
  const ttl = `
@prefix : <https://example.org/test#> .
@prefix gufo: <http://purl.org/nemo/gufo#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

:MarkupCharacter a owl:Class ; rdfs:label "Markup Character"@en ;
    owl:disjointUnionOf ( :NameCharacter :FunctionCharacter ) .
:NameCharacter a owl:Class ; rdfs:subClassOf :MarkupCharacter ; rdfs:label "Name Character"@en .
:FunctionCharacter a owl:Class ; rdfs:subClassOf :MarkupCharacter ; rdfs:label "Function Character"@en ;
    owl:oneOf ( :RE :RS ) .
:RE a :FunctionCharacter ; rdfs:label "RE"@en .
:RS a :FunctionCharacter ; rdfs:label "RS"@en .
`;
  const project = transformTurtleText(ttl, { packageName: 't', projectName: 't' });
  const cls = classes(project);

  it('emits a oneOf class that is in a disjoint-union as a plain class, not enum', () => {
    const fc = cls.get('Function Character');
    expect(fc).toBeDefined();
    expect(fc!.stereotype).toBeNull();
    expect(fc!.literals).toBeNull();
  });

  it('still emits a pure-leaf oneOf as an enumeration', () => {
    // Connector (from declarative-core) is a leaf oneOf -> enum
    const c2 = classes(load([FIX('declarative-core.ttl')])).get('Connector');
    expect(c2!.stereotype).toBe('enumeration');
    expect(c2!.literals).not.toBeNull();
  });
});
