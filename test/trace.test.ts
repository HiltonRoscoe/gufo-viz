import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createDiagram } from '../src/diagram.js';
import { renderHtml } from '../src/html.js';
import { loadStores } from '../src/index.js';
import { loadClassTraces } from '../src/trace.js';
import { renderSvg } from '../src/render.js';

const temporary: string[] = [];
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });
const temp = () => {
  const path = mkdtempSync(join(tmpdir(), 'gufo-viz-trace-'));
  temporary.push(path);
  return path;
};
const sha256 = (text: string) => 'sha256:' + createHash('sha256').update(text).digest('hex');
const NS = 'https://example.org/#';

function fixture(options: { xml: string; locator: string; digest?: string; mediaType?: string; canonicalOnEvaluation?: string; omitPath?: boolean }) {
  const root = temp();
  const ontology = join(root, 'ontology');
  mkdirSync(join(root, 'references'), { recursive: true });
  mkdirSync(ontology);
  writeFileSync(join(ontology, 'domain.ttl'), `
    @prefix : <${NS}> .
    @prefix owl: <http://www.w3.org/2002/07/owl#> .
    @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
    @prefix cov: <https://hiltonroscoe.com/ns/gufo/coverage#> .
    :Root a owl:Class ; rdfs:label "Root" ; cov:clauseNumber "2.1" .
    :named a owl:ObjectProperty ; rdfs:domain :Root ; rdfs:range :Root ; cov:clauseNumber "2.1" .
  `);
  writeFileSync(join(root, 'references', 'sample.xml'), options.xml);
  const digest = options.digest ?? sha256(options.xml);
  const url = options.canonicalOnEvaluation ? ` ;\n        cit:canonicalUrl "${options.canonicalOnEvaluation}"^^xsd:anyURI` : '';
  writeFileSync(join(ontology, 'citations.ttl'), `
    @prefix : <${NS}> .
    @prefix cit: <https://hiltonroscoe.com/ns/gufo/citation#> .
    @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
    :pub cit:hasSource :xml , :html .
    :xml cit:sourceDigest "${digest}" ; cit:cachePath "references/sample.xml" ;
        cit:mediaType "${options.mediaType ?? 'application/xml'}" ; cit:evaluationCopy true ;
        cit:xpathContext "ex=https://example.test/ns"${url} .
    :html cit:sourceDigest "${sha256('html')}" ; cit:cachePath "references/missing.html" ;
        cit:canonicalUrl "https://example.test/spec"^^xsd:anyURI ;
        cit:mediaType "text/html" ; cit:evaluationCopy false .
  `);
  if (!options.omitPath) {
    writeFileSync(join(ontology, 'clauses.ttl'), `
      @prefix : <${NS}> .
      @prefix cov: <https://hiltonroscoe.com/ns/gufo/coverage#> .
      @prefix cit: <https://hiltonroscoe.com/ns/gufo/citation#> .
      :Clause-2_1 cov:clauseNumber "2.1" ; cit:locatedIn :xml ; cit:locator "${options.locator}" .
    `);
  }
  return { root, ontology, digest };
}

async function panel(root: string, ontology: string, omit = false) {
  const files = [join(ontology, 'domain.ttl')];
  const store = loadStores(files);
  const diagram = createDiagram(store, 'Example');
  const traces = loadClassTraces({
    classes: store,
    sidecarDir: ontology,
    cacheRoot: root,
    omitSourceText: omit,
  });
  const html = renderHtml('Example', [{ name: 'overview', diagram, svg: await renderSvg(diagram) }], traces);
  return { traces, html, diagram };
}

describe('source cache', () => {
  it('shows the located section when the digest matches', async () => {
    const xml = '<doc><div id="sec">Well-formed sample</div><div xml:id="other">No</div></doc>';
    const { root, ontology, digest } = fixture({ xml, locator: 'element(sec)' });
    const { traces, html, diagram } = await panel(root, ontology);
    const trace = traces[NS + 'Root'];
    expect(trace?.clauseNumber).toBe('2.1');
    expect(trace?.locator).toBe('element(sec)');
    expect(trace?.digest).toBe(digest);
    expect(trace?.cachePath).toBe('references/sample.xml');
    expect(trace?.sectionText).toBe('Well-formed sample');
    expect(trace?.canonicalUrl).toBeUndefined();
    expect(traces[NS + 'named']).toBeUndefined();
    expect(html).toContain('Well-formed sample');
    expect(html).toContain(digest);
    expect(diagram.nodes.map(node => node.iri)).toEqual([NS + 'Root']);
    expect(JSON.stringify(diagram)).not.toContain('Well-formed sample');
  });

  it('evaluates xpath() with the copy prefix context and prefers xml:id', async () => {
    const xml = '<doc xmlns:ex="https://example.test/ns"><div id="sec">Plain</div><ex:note xml:id="sec">Named</ex:note></doc>';
    const preferred = fixture({ xml, locator: 'element(sec)' });
    expect((await panel(preferred.root, preferred.ontology)).traces[NS + 'Root']?.sectionText).toBe('Named');
    const path = fixture({ xml, locator: 'xpath(//ex:note)' });
    expect((await panel(path.root, path.ontology)).traces[NS + 'Root']?.sectionText).toBe('Named');
  });

  it('keeps the digest and drops the section when text is omitted or the cache is absent or different', async () => {
    const xml = '<doc><div id="sec">Secret section</div></doc>';
    const matched = fixture({
      xml,
      locator: 'element(sec)',
      canonicalOnEvaluation: 'https://example.test/pinned',
    });
    const omitted = await panel(matched.root, matched.ontology, true);
    expect(omitted.traces[NS + 'Root']?.sectionText).toBeUndefined();
    expect(omitted.traces[NS + 'Root']?.canonicalUrl).toBe('https://example.test/pinned');
    expect(omitted.html).not.toContain('Secret section');
    expect(omitted.html).toContain('https://example.test/pinned');
    expect(omitted.html).toContain("connect-src 'none'");

    const missing = fixture({ xml, locator: 'element(sec)' });
    rmSync(join(missing.root, 'references', 'sample.xml'));
    const absent = await panel(missing.root, missing.ontology);
    expect(absent.traces[NS + 'Root']?.digest).toBe(missing.digest);
    expect(absent.traces[NS + 'Root']?.sectionText).toBeUndefined();
    expect(absent.traces[NS + 'Root']?.note).toMatch(/not in this checkout/);
    expect(absent.html).not.toContain('Secret section');

    const wrong = fixture({ xml, locator: 'element(sec)', digest: sha256('other') });
    const mismatch = await panel(wrong.root, wrong.ontology);
    expect(mismatch.traces[NS + 'Root']?.note).toBe('The cache does not match the recorded digest.');
    expect(mismatch.traces[NS + 'Root']?.sectionText).toBeUndefined();
    expect(mismatch.html).not.toContain('Secret section');
  });

  it('does not read a cache path that escapes the checkout', async () => {
    const root = temp();
    const ontology = join(root, 'ontology');
    mkdirSync(ontology);
    writeFileSync(join(root, 'secret.xml'), '<doc><div id="sec">Outside</div></doc>');
    writeFileSync(join(ontology, 'domain.ttl'), `
      @prefix : <${NS}> .
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      @prefix cov: <https://hiltonroscoe.com/ns/gufo/coverage#> .
      :Root a owl:Class ; cov:clauseNumber "2.1" .
    `);
    writeFileSync(join(ontology, 'citations.ttl'), `
      @prefix : <${NS}> .
      @prefix cit: <https://hiltonroscoe.com/ns/gufo/citation#> .
      :pub cit:hasSource :xml .
      :xml cit:sourceDigest "${sha256('x')}" ; cit:cachePath "../secret.xml" ;
          cit:mediaType "application/xml" ; cit:evaluationCopy true .
    `);
    writeFileSync(join(ontology, 'clauses.ttl'), `
      @prefix : <${NS}> .
      @prefix cov: <https://hiltonroscoe.com/ns/gufo/coverage#> .
      @prefix cit: <https://hiltonroscoe.com/ns/gufo/citation#> .
      :Clause cov:clauseNumber "2.1" ; cit:locatedIn :xml ; cit:locator "element(sec)" .
    `);
    const { traces, html } = await panel(root, ontology);
    expect(traces[NS + 'Root']?.sectionText).toBeUndefined();
    expect(traces[NS + 'Root']?.note).toMatch(/not inside the cache root/);
    expect(html).not.toContain('Outside');
  });

  it('leaves the diagram alone when the sidecar is missing and still shows a clause number', async () => {
    const root = temp();
    const ontology = join(root, 'ontology');
    mkdirSync(ontology);
    writeFileSync(join(ontology, 'domain.ttl'), `
      @prefix : <${NS}> .
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      @prefix cov: <https://hiltonroscoe.com/ns/gufo/coverage#> .
      :Root a owl:Class ; cov:clauseNumber "2.1" .
    `);
    const files = [join(ontology, 'domain.ttl')];
    const withSidecar = createDiagram(loadStores(files), 'Example');
    const traces = loadClassTraces({
      classes: loadStores(files),
      sidecarDir: ontology,
      cacheRoot: root,
      omitSourceText: false,
    });
    expect(traces[NS + 'Root']).toEqual({ clauseNumber: '2.1' });
    expect(withSidecar.nodes).toHaveLength(1);
    expect(withSidecar.edges).toEqual([]);
  });

  it('omits source text from the render command', () => {
    const xml = '<doc><div id="sec">Command section</div></doc>';
    const { root, ontology } = fixture({ xml, locator: 'element(sec)' });
    const cwd = temp();
    const cli = join(process.cwd(), 'src/cli.ts');
    const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
    const result = spawnSync(process.execPath, ['--import', tsx, cli, 'render',
      '--input-root', ontology, '--cache-root', root, '--omit-source-text',
      '-o', join(cwd, 'model.html'), join(ontology, 'domain.ttl')], { cwd, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    const html = readFileSync(join(cwd, 'model.html'), 'utf8');
    expect(html).toContain('2.1');
    expect(html).not.toContain('Command section');
  });
});
