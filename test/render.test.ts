import { describe, expect, it } from 'vitest';
import { parseTurtleText } from '../src/parse.js';
import { createDiagram, selectView } from '../src/diagram.js';
import { diagramToDot, renderSvg } from '../src/render.js';
import { renderHtml } from '../src/html.js';

const prefixes = `
@prefix : <https://example.org/#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix gufo: <http://purl.org/nemo/gufo#> .
`;
const diagram = (text: string) => createDiagram(parseTurtleText(prefixes + text), 'Test');

describe('diagram projection', () => {
  it('keeps equal labels distinct and diagram identity stable across reorder', () => {
    const a = ':A a owl:Class, gufo:Kind; rdfs:label "Same".';
    const b = ':B a owl:Class; rdfs:label "Same"; rdfs:subClassOf :A.';
    const first = diagram(a + '\n' + b);
    const second = diagram(b + '\n' + a);
    expect(first.nodes).toHaveLength(2);
    expect(first.nodes.map(n => [n.iri, n.id])).toEqual(second.nodes.map(n => [n.iri, n.id]));
    expect(first.edges).toEqual(second.edges);
  });

  it('shows external parents and property endpoints without inventing stereotypes', () => {
    const d = diagram(`
      :A a owl:Class; rdfs:subClassOf <https://other.org/Parent>.
      :B a owl:Class; rdfs:subClassOf <http://purl.org/co/List>.
      :p a owl:ObjectProperty; rdfs:domain :A; rdfs:range <http://purl.org/co/List>.
    `);
    expect(d.nodes.filter(n => n.unavailable).map(n => n.iri)).toEqual([
      'http://purl.org/co/List', 'https://other.org/Parent',
    ]);
    expect(d.nodes.filter(n => n.unavailable).every(n => n.stereotype === null)).toBe(true);
    expect(d.edges.map(e => e.kind).sort()).toEqual(['generalization', 'generalization', 'relation']);
    expect(d.diagnostics.filter(e => e.code === 'unloaded-class')).toHaveLength(2);
  });

  it('does not label loaded foundational definitions as unavailable', () => {
    const d = diagram(`
      :A a owl:Class; rdfs:subClassOf <http://purl.org/co/List>.
      <http://purl.org/co/List> a owl:Class.
    `);
    expect(d.nodes.find(n => n.iri === 'http://purl.org/co/List')?.unavailable).toBe(false);
    expect(d.diagnostics.some(e => e.code === 'unloaded-class')).toBe(false);
  });

  it('reports unsupported unions, equivalence, attributes, and qualified bounds', () => {
    const d = diagram(`
      :A a owl:Class; owl:equivalentClass :B.
      :B a owl:Class.
      :p a owl:ObjectProperty; rdfs:domain [owl:unionOf (:A :B)]; rdfs:range :B.
      :q a owl:ObjectProperty; rdfs:domain :A; rdfs:range :B.
      :A rdfs:subClassOf [a owl:Restriction; owl:onProperty :q;
        owl:qualifiedCardinality 2; owl:onClass :B].
      :value a owl:DatatypeProperty.
    `);
    expect(d.edges.filter(e => e.kind === 'relation')).toHaveLength(1);
    expect(d.edges.find(e => e.kind === 'relation')?.targetCardinality).toEqual({
      value: '0..*', declared: false,
    });
    expect(d.diagnostics.map(e => e.code)).toEqual(expect.arrayContaining([
      'unsupported-endpoint', 'equivalent-class', 'datatype-property', 'qualified-cardinality',
    ]));
  });

  it('intersects functional and asserted bounds, and suppresses contradictory bounds', () => {
    const d = diagram(`
      :A a owl:Class; rdfs:subClassOf
        [a owl:Restriction; owl:onProperty :p; owl:minCardinality 1],
        [a owl:Restriction; owl:onProperty :q; owl:minCardinality 2].
      :B a owl:Class.
      :p a owl:ObjectProperty, owl:FunctionalProperty; rdfs:domain :A; rdfs:range :B.
      :q a owl:ObjectProperty, owl:FunctionalProperty; rdfs:domain :A; rdfs:range :B.
    `);
    expect(d.edges.find(e => e.iri.endsWith('/#p'))?.targetCardinality).toEqual({
      value: '1..1', declared: true,
    });
    expect(d.edges.find(e => e.iri.endsWith('/#q'))?.targetCardinality.value).toBe('?');
    expect(d.diagnostics.some(e => e.code === 'contradictory-cardinality')).toBe(true);
  });

  it('retains generalization sets, hierarchy enumeration warnings and categorization', () => {
    const d = diagram(`
      :A a owl:Class; owl:disjointUnionOf (:B :C).
      :B a owl:Class; rdfs:subClassOf :A; owl:oneOf (:one :two).
      :C a owl:Class; rdfs:subClassOf :A.
      :T a owl:Class, gufo:Type; gufo:categorizes :A.
    `);
    expect(d.gensets).toHaveLength(1);
    expect(d.gensets[0].specifics).toHaveLength(2);
    expect(d.diagnostics.some(e => e.code === 'enumeration-hierarchy')).toBe(true);
    expect(d.edges.some(e => e.kind === 'categorization')).toBe(true);
    const dot = diagramToDot(d);
    expect(dot).toContain('{disjoint, complete}');
    expect(dot).toContain('arrowhead="empty"');
  });

  it('returns no diagram when the ontology defines no domain class', () => {
    const d = diagram(':o a owl:Ontology. :p a owl:ObjectProperty; rdfs:domain :X; rdfs:range :Y.');
    expect(d.nodes).toEqual([]);
    expect(d.edges).toEqual([]);
    expect(d.gensets).toEqual([]);
    expect(d.diagnostics).toEqual([]);
  });

  it('skips a view that defines no domain class and keeps one-hop boundary references', () => {
    const d = diagram(':A a owl:Class. :B a owl:Class. :C a owl:Class.');
    d.nodes[0].files = ['a.ttl'];
    d.nodes[1].files = ['b.ttl'];
    d.nodes[2].files = ['c.ttl'];
    d.edges.push({
      id: 'ab', kind: 'generalization', iri: d.nodes[0].iri,
      source: d.nodes[0].id, target: d.nodes[1].id, name: '', stereotype: null,
      files: ['a.ttl'], sourceCardinality: { value: '', declared: false },
      targetCardinality: { value: '', declared: false },
    }, {
      id: 'bc', kind: 'generalization', iri: d.nodes[1].iri,
      source: d.nodes[1].id, target: d.nodes[2].id, name: '', stereotype: null,
      files: ['b.ttl'], sourceCardinality: { value: '', declared: false },
      targetCardinality: { value: '', declared: false },
    });
    const moduleView = selectView(d, ['a.ttl']);
    expect(moduleView?.nodes).toHaveLength(2);
    expect(selectView(d, ['missing.ttl'])).toBeNull();
  });
});

describe('local rendering', () => {
  it('renders unsafe/Unicode labels, parallel and self edges without active markup', async () => {
    const d = diagram(`
      :A a owl:Class; rdfs:label "</script><img src=x onerror=alert(1)> Café".
      :B a owl:Class.
      :p a owl:ObjectProperty; rdfs:domain :A; rdfs:range :B.
      :q a owl:ObjectProperty; rdfs:domain :A; rdfs:range :B.
      :self a owl:ObjectProperty; rdfs:domain :A; rdfs:range :A.
    `);
    const svg = await renderSvg(d);
    expect(svg).toContain('<svg');
    expect(svg).toContain('Café');
    expect(svg).not.toContain('<img');
    for (const item of [...d.nodes, ...d.edges]) expect(svg).toContain(`id="${item.id}"`);
    const html = renderHtml('Test', [{ name: 'overview', diagram: d, svg }]);
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('\\u003c/script>');
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href=/);
    expect(html).toContain('id="views"');
    expect(html).toContain('id="search"');
    d.nodes[0].clause = {
      clauseNumber: '3',
      canonicalUrl: 'javascript:alert(1)',
      section: '</script><img src=x onerror=alert(1)>',
    };
    const sourced = renderHtml('Test', [{ name: 'overview', diagram: d, svg }]);
    const marker = '<script id="data" type="application/json">';
    const start = sourced.indexOf(marker) + marker.length;
    const data = sourced.slice(start, sourced.indexOf('</script>', start));
    expect(data).not.toContain('<');
    expect(sourced).toContain('\\u003c/script>');
    expect(sourced).toContain("url.protocol === 'http:'");
    expect(sourced).toContain("connect-src 'none'");
  });
});
