import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadStores } from '../src/index.js';
import { createDiagram, selectView } from '../src/diagram.js';
import { annotateSources, CACHE_MISMATCH, CITATION_NS, COVERAGE_NS } from '../src/source.js';

const temporary: string[] = [];
const temp = () => {
  const path = mkdtempSync(join(tmpdir(), 'gufo-viz-source-'));
  temporary.push(path);
  return path;
};
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });

const digest = (bytes: Buffer) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const SECTION = 'Logical structures define elements.';
const xml = Buffer.from(`<?xml version="1.0"?>
<spec>
  <div xml:id="sec-logical"><p>${SECTION}</p></div>
  <div id="sec-logical">Bare identifier section.</div>
  <div id="sec-bare">Bare identifier section.</div>
  <s:div xmlns:s="https://example.org/spec">Prefixed logical structures.</s:div>
</spec>
`);

function ontology(root: string) {
  const dir = join(root, 'ontology');
  mkdirSync(dir);
  const prefix = `@prefix : <https://example.org/xml#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix cov: <${COVERAGE_NS}> .
@prefix cit: <${CITATION_NS}> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;
  writeFileSync(join(dir, 'foundational.ttl'), `${prefix}
:Document a owl:Class ; cov:clauseNumber "3" .
:Other a owl:Class .
`);
  return { dir, prefix, module: join(dir, 'foundational.ttl') };
}

function citation(prefix: string, bytes: Buffer): string {
  return `${prefix}
:recXml cit:sourceDigest "${digest(bytes)}" ;
  cit:cachePath "references/spec.xml" ;
  cit:canonicalUrl "https://example.org/TR/spec"^^xsd:anyURI ;
  cit:mediaType "application/xml" ;
  cit:evaluationCopy true ;
  cit:xpathContext "s=https://example.org/spec" .
`;
}

function layout(options?: { locator?: string; citationName?: string; bytes?: Buffer }) {
  const root = temp();
  const { dir, prefix, module } = ontology(root);
  const bytes = options?.bytes ?? xml;
  mkdirSync(join(root, 'references'));
  writeFileSync(join(root, 'references', 'spec.xml'), bytes);
  const locator = options?.locator ?? 'element(sec-logical)';
  writeFileSync(join(dir, 'clauses.ttl'), `${prefix}
:Clause-3 cov:clauseNumber "3" ; cit:locatedIn :recXml ; cit:locator "${locator}" .
:CitationDecoy a owl:Class ; cov:clauseNumber "9" .
`);
  writeFileSync(join(dir, options?.citationName ?? 'references.ttl'), citation(prefix, bytes));
  const store = loadStores([module]);
  const diagram = createDiagram(store, 'XML');
  return { root, dir, module, bytes, store, diagram };
}

function sourceOf(diagram: ReturnType<typeof createDiagram>, name: string) {
  return diagram.nodes.find(node => node.name === name)?.clause;
}

describe('clause cache join', () => {
  it('shows the xml:id section when the raw-byte digest matches', () => {
    const { root, dir, store, diagram } = layout();
    const annotated = annotateSources(diagram, store, { inputRoot: dir, cacheRoot: root });
    expect(annotated.nodes.map(node => node.name).sort()).toEqual(['Document', 'Other']);
    expect(sourceOf(annotated, 'Document')).toEqual({
      clauseNumber: '3',
      locator: 'element(sec-logical)',
      digest: digest(xml),
      cachePath: 'references/spec.xml',
      canonicalUrl: 'https://example.org/TR/spec',
      section: SECTION,
    });
    expect(sourceOf(annotated, 'Other')).toBeUndefined();
    const view = selectView(annotated, [join(dir, 'foundational.ttl')]);
    expect(sourceOf(view!, 'Document')?.section).toBe(SECTION);
  });

  it('prefers xml:id over a same-named id and falls back to a bare id', () => {
    const preferred = layout();
    const bare = layout({ locator: 'element(sec-bare)' });
    expect(sourceOf(annotateSources(preferred.diagram, preferred.store, { inputRoot: preferred.dir, cacheRoot: preferred.root }), 'Document')?.section).toBe(SECTION);
    expect(sourceOf(annotateSources(bare.diagram, bare.store, { inputRoot: bare.dir, cacheRoot: bare.root }), 'Document')?.section).toBe('Bare identifier section.');
  });

  it('evaluates one xpath element with cit:xpathContext and refuses a node set', () => {
    const one = layout({ locator: 'xpath(//s:div)' });
    const many = layout({ locator: 'xpath(//div)' });
    expect(sourceOf(annotateSources(one.diagram, one.store, { inputRoot: one.dir, cacheRoot: one.root }), 'Document')?.section).toBe('Prefixed logical structures.');
    const refused = sourceOf(annotateSources(many.diagram, many.store, { inputRoot: many.dir, cacheRoot: many.root }), 'Document');
    expect(refused?.section).toBeUndefined();
    expect(refused?.note).toBeUndefined();
    expect(refused?.locator).toBe('xpath(//div)');
  });

  it('reads every citation module name and keeps a missing file from failing the digest', () => {
    for (const citationName of ['references-abox.ttl', 'citations.ttl']) {
      const sample = layout({ citationName });
      expect(sourceOf(annotateSources(sample.diagram, sample.store, { inputRoot: sample.dir, cacheRoot: sample.root }), 'Document')?.section).toBe(SECTION);
    }
    const merged = layout();
    const prefix = readFileSync(join(merged.dir, 'foundational.ttl'), 'utf8').split(':Document')[0];
    writeFileSync(join(merged.dir, 'references.ttl'), `${prefix}:unused cit:cachePath "references/other.xml" .\n`);
    writeFileSync(join(merged.dir, 'citations.ttl'), citation(prefix, merged.bytes));
    expect(sourceOf(annotateSources(merged.diagram, merged.store, { inputRoot: merged.dir, cacheRoot: merged.root }), 'Document')?.section).toBe(SECTION);

    const missing = layout();
    rmSync(join(missing.root, 'references', 'spec.xml'));
    const absent = sourceOf(annotateSources(missing.diagram, missing.store, { inputRoot: missing.dir, cacheRoot: missing.root }), 'Document');
    expect(absent).toMatchObject({ clauseNumber: '3', digest: digest(xml), cachePath: 'references/spec.xml' });
    expect(absent?.section).toBeUndefined();
    expect(absent?.note).toBeUndefined();
  });

  it('rejects a newline-normalized digest and a cache path that leaves the root', () => {
    const crlf = Buffer.from('<spec>\r\n<div xml:id="sec">Line ending section.</div>\r\n</spec>\r\n');
    const sample = layout({ bytes: crlf, locator: 'element(sec)' });
    expect(digest(crlf)).not.toBe(digest(Buffer.from(crlf.toString('utf8').replace(/\r\n/g, '\n'))));
    expect(sourceOf(annotateSources(sample.diagram, sample.store, { inputRoot: sample.dir, cacheRoot: sample.root }), 'Document')?.section).toBe('Line ending section.');

    const prefix = readFileSync(join(sample.dir, 'references.ttl'), 'utf8');
    const normalized = digest(Buffer.from(crlf.toString('utf8').replace(/\r\n/g, '\n')));
    writeFileSync(join(sample.dir, 'references.ttl'), prefix.replace(digest(crlf), normalized));
    const mismatch = sourceOf(annotateSources(sample.diagram, sample.store, { inputRoot: sample.dir, cacheRoot: sample.root }), 'Document');
    expect(mismatch?.note).toBe(CACHE_MISMATCH);
    expect(mismatch?.section).toBeUndefined();
    expect(mismatch?.digest).toBe(normalized);

    const secret = Buffer.from('<spec><div xml:id="sec">Secret bytes must stay outside.</div></spec>');
    writeFileSync(join(sample.root, 'secret.xml'), secret);
    const escaped = prefix
      .replace(digest(crlf), digest(secret))
      .replace('references/spec.xml', '../secret.xml');
    writeFileSync(join(sample.dir, 'references.ttl'), escaped);
    const refused = sourceOf(annotateSources(sample.diagram, sample.store, { inputRoot: sample.dir, cacheRoot: sample.root }), 'Document');
    expect(refused?.section).toBeUndefined();
    expect(refused?.note).toBeUndefined();
    expect(JSON.stringify(refused)).not.toContain('Secret bytes must stay outside.');
  });

  it.skipIf(process.platform === 'win32')('does not follow a cache symlink out of the root', () => {
    const sample = layout();
    const outsideRoot = temp();
    const secret = join(outsideRoot, 'secret.xml');
    const outside = Buffer.from('<spec><div xml:id="sec-logical">Secret bytes must stay outside.</div></spec>');
    writeFileSync(secret, outside);
    rmSync(join(sample.root, 'references', 'spec.xml'));
    symlinkSync(secret, join(sample.root, 'references', 'spec.xml'));
    const prefix = readFileSync(join(sample.dir, 'references.ttl'), 'utf8').replace(digest(xml), digest(outside));
    writeFileSync(join(sample.dir, 'references.ttl'), prefix);
    const refused = sourceOf(annotateSources(sample.diagram, sample.store, { inputRoot: sample.dir, cacheRoot: sample.root }), 'Document');
    expect(refused?.section).toBeUndefined();
    expect(refused?.note).toBeUndefined();
  });

  it('omits the section, skips non-evaluation copies, and leaves an ambiguous clause unlabeled', () => {
    const sample = layout();
    const omitted = sourceOf(annotateSources(sample.diagram, sample.store, {
      inputRoot: sample.dir, cacheRoot: sample.root, omitSourceText: true,
    }), 'Document');
    expect(omitted?.section).toBeUndefined();
    expect(omitted).toMatchObject({
      clauseNumber: '3', digest: digest(xml), canonicalUrl: 'https://example.org/TR/spec',
    });
    expect(omitted?.note).toBeUndefined();

    const htmlCopy = readFileSync(join(sample.dir, 'references.ttl'), 'utf8')
      .replace('application/xml', 'text/html')
      .replace('cit:evaluationCopy true', 'cit:evaluationCopy false');
    writeFileSync(join(sample.dir, 'references.ttl'), htmlCopy);
    const html = sourceOf(annotateSources(sample.diagram, sample.store, { inputRoot: sample.dir, cacheRoot: sample.root }), 'Document');
    expect(html?.section).toBeUndefined();
    expect(html?.note).toBeUndefined();

    writeFileSync(join(sample.dir, 'clauses.ttl'), readFileSync(join(sample.dir, 'clauses.ttl'), 'utf8') + `
:Clause-3b cov:clauseNumber "3" ; cit:locator "element(sec-bare)" .
`);
    expect(sourceOf(annotateSources(sample.diagram, sample.store, { inputRoot: sample.dir, cacheRoot: sample.root }), 'Document')).toEqual({ clauseNumber: '3' });
  });

  it('shows the class clause number when the sidecar is missing and rejects a broken sidecar', () => {
    const root = temp();
    const { dir, module } = ontology(root);
    const store = loadStores([module]);
    const diagram = createDiagram(store, 'XML');
    const annotated = annotateSources(diagram, store, { inputRoot: dir, cacheRoot: root });
    expect(annotated.edges).toEqual(diagram.edges);
    expect(annotated.nodes.map(node => node.name).sort()).toEqual(['Document', 'Other']);
    expect(sourceOf(annotated, 'Document')).toEqual({ clauseNumber: '3' });
    writeFileSync(join(dir, 'clauses.ttl'), 'not turtle');
    expect(() => annotateSources(diagram, store, { inputRoot: dir, cacheRoot: root })).toThrow();
  });
});
