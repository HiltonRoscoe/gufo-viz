import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolveInputs } from '../src/config.js';
import { writeOutput } from '../src/output.js';
import { createHash } from 'node:crypto';
import { loadStores } from '../src/index.js';
import { createDiagram } from '../src/diagram.js';

const temporary: string[] = [];
const temp = () => {
  const path = mkdtempSync(join(tmpdir(), 'gufo-viz-test-'));
  temporary.push(path);
  return path;
};
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });
const ttl = '@prefix : <https://example.org/#>. @prefix owl: <http://www.w3.org/2002/07/owl#>. :A a owl:Class.';
const cli = resolve('src/cli.ts');
const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
function run(args: string[], cwd: string) {
  return spawnSync(process.execPath, ['--import', tsx, cli, ...args], {
    cwd, encoding: 'utf8', timeout: 15000,
  });
}

describe('standalone CLI', () => {
  it('renders SVG and offline HTML from configuration, independent of cwd', () => {
    const root = temp();
    writeFileSync(join(root, 'a.ttl'), ttl);
    writeFileSync(join(root, 'b.ttl'), ttl.replace(':A', ':B'));
    writeFileSync(join(root, 'viz.json'), JSON.stringify({
      title: 'Example', modules: { a: 'a.ttl', b: 'b.ttl' }, views: { core: ['a', 'b'] },
    }));
    const cwd = temp();
    const result = run(['render', '--config', join(root, 'viz.json'), '-o', 'model.html'], cwd);
    expect(result.status, result.stderr).toBe(0);
    const html = readFileSync(join(cwd, 'model.html'), 'utf8');
    expect(html).toContain('Example - gufo-viz');
    expect(html).toContain('"name":"core"');
    const svgResult = run(['render', '--config', join(root, 'viz.json'), '--view', 'a', '--format', 'svg', '-o', 'model.svg'], cwd);
    expect(svgResult.status, svgResult.stderr).toBe(0);
    const svg = readFileSync(join(cwd, 'model.svg'), 'utf8');
    expect(svg).toContain('>A<');
    expect(svg).not.toContain('>B<');
  });

  it('preserves legacy JSON CLI including a file literally named render', () => {
    const cwd = temp();
    writeFileSync(join(cwd, 'render'), ttl);
    const result = run(['render', '-o', 'model.json', '--package', 'example'], cwd);
    expect(result.status, result.stderr).toBe(0);
    const model = JSON.parse(readFileSync(join(cwd, 'model.json'), 'utf8'));
    expect(model.type).toBe('Project');
    expect(model.diagrams).toBeNull();
    expect(model.model.contents[0].name).toBe('example');
    expect(model.model.contents[0].contents[0].name).toBe('A');
  });

  it('leaves previous output intact on strict, parsing, config, view and input failures', () => {
    const cwd = temp();
    writeFileSync(join(cwd, 'a.ttl'), ttl + ' :p a owl:DatatypeProperty.');
    writeFileSync(join(cwd, 'bad.ttl'), 'not turtle');
    writeFileSync(join(cwd, 'viz.json'), '{"modules":{"a":"a.ttl"},"views":{"bad":["missing"]}}');
    const output = join(cwd, 'model.html');
    const failures = [
      ['a.ttl', '--strict'],
      ['bad.ttl'], ['missing.ttl'],
      ['--config', 'viz.json'], ['a.ttl', '--view', 'missing'],
      ['a.ttl', '--format', 'pdf'], [],
    ];
    for (const args of failures) {
      writeFileSync(output, 'previous result');
      const result = run(['render', ...args, '-o', output], cwd);
      expect(result.status, result.stderr).not.toBe(0);
      expect(result.stderr).toMatch(/gufo-viz:/);
      expect(readFileSync(output, 'utf8')).toBe('previous result');
    }
    const dir = join(cwd, 'directory');
    mkdirSync(dir);
    expect(() => writeOutput(dir, 'new')).toThrow();
    const overwrite = run(['render', 'a.ttl', '-o', 'a.ttl'], cwd);
    expect(overwrite.status).not.toBe(0);
    expect(readFileSync(join(cwd, 'a.ttl'), 'utf8')).toBe(ttl + ' :p a owl:DatatypeProperty.');
  }, 20000);

  it('skips modules and named views that define no domain class', () => {
    const root = temp();
    const ontology = join(root, 'ontology');
    mkdirSync(ontology);
    const prefix = '@prefix : <https://example.org/#>. @prefix owl: <http://www.w3.org/2002/07/owl#>. @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.';
    writeFileSync(join(ontology, 'foundational.ttl'), prefix + ' :o a owl:Ontology; rdfs:comment "No domain class is declared in this module.".');
    writeFileSync(join(ontology, 'alignment.ttl'), prefix + ' :o rdfs:comment "Declarations only.".');
    writeFileSync(join(ontology, 'language.ttl'), prefix + ' :A a owl:Class.');
    writeFileSync(join(root, 'viz.json'), JSON.stringify({
      title: 'Split',
      modules: { foundational: 'foundational.ttl', alignment: 'alignment.ttl', language: 'language.ttl' },
      views: { spine: ['foundational', 'alignment'], domain: ['language'] },
    }));
    const cwd = temp();
    const output = join(cwd, 'site', 'index.html');
    const result = run([
      'render', '--config', join(root, 'viz.json'), '--input-root', ontology,
      '--format', 'html', '-o', output,
    ], cwd);
    expect(result.status, result.stderr).toBe(0);
    const html = readFileSync(output, 'utf8');
    expect(html).toContain('"name":"overview"');
    expect(html).toContain('"name":"language"');
    expect(html).toContain('"name":"domain"');
    expect(html).toContain('"name":"A"');
    expect(html).toContain('https://example.org/#A');
    expect(html).not.toContain('"name":"foundational"');
    expect(html).not.toContain('"name":"alignment"');
    expect(html).not.toContain('"name":"spine"');
    expect(result.stdout).toMatch(/Skipped view foundational: no domain classes defined in its modules/);
    expect(result.stdout).toMatch(/Skipped view alignment: no domain classes defined in its modules/);
    expect(result.stdout).toMatch(/Skipped view spine: no domain classes defined in its modules/);
    const selected = run([
      'render', '--config', join(root, 'viz.json'), '--input-root', ontology,
      '--view', 'foundational', '--format', 'svg', '-o', join(cwd, 'empty.svg'),
    ], cwd);
    expect(selected.status, selected.stderr).toBe(0);
    expect(selected.stdout).toMatch(/Selected view foundational defines no domain classes; nothing to draw/);
    expect(existsSync(join(cwd, 'empty.svg'))).toBe(false);
  }, 20000);

  it('succeeds and writes nothing when no domain class is declared', () => {
    const cwd = temp();
    const ontology = join(cwd, 'ontology');
    mkdirSync(ontology);
    const bare = '@prefix : <https://example.org/#>. @prefix owl: <http://www.w3.org/2002/07/owl#>. :o a owl:Ontology.';
    writeFileSync(join(ontology, 'foundational.ttl'), bare);
    writeFileSync(join(cwd, 'viz.json'), JSON.stringify({ modules: { foundational: 'foundational.ttl' } }));
    const output = join(cwd, 'site', 'index.html');
    writeFileSync(join(cwd, 'kept.html'), 'previous result');
    const result = run([
      'render', '--config', 'viz.json', '--input-root', ontology, '--format', 'html', '-o', output,
    ], cwd);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/No domain classes; nothing to draw/);
    expect(existsSync(output)).toBe(false);
    const again = run(['render', join(ontology, 'foundational.ttl'), '--strict', '-o', 'kept.html'], cwd);
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toMatch(/No domain classes; nothing to draw/);
    expect(readFileSync(join(cwd, 'kept.html'), 'utf8')).toBe('previous result');
  });

  it('joins the selected class to the cached section and omits that text for pages', () => {
    const root = temp();
    const ontology = join(root, 'ontology');
    const ci = join(root, 'ci');
    mkdirSync(ontology);
    mkdirSync(ci);
    mkdirSync(join(root, 'references'));
    const section = 'Logical structures define elements.';
    const bytes = Buffer.from(`<?xml version="1.0"?>\n<spec><div xml:id="sec-logical"><p>${section}</p></div></spec>\n`);
    writeFileSync(join(root, 'references', 'spec.xml'), bytes);
    const hash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
    const prefixes = `@prefix : <https://example.org/xml#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix cov: <https://hiltonroscoe.com/ns/gufo/coverage#> .
@prefix cit: <https://hiltonroscoe.com/ns/gufo/citation#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
`;
    writeFileSync(join(ontology, 'foundational.ttl'), `${prefixes}:Document a owl:Class ; cov:clauseNumber "3" .`);
    writeFileSync(join(ontology, 'clauses.ttl'), `${prefixes}:Clause-3 cov:clauseNumber "3" ; cit:locatedIn :recXml ; cit:locator "element(sec-logical)" .
:CitationDecoy a owl:Class .`);
    writeFileSync(join(ontology, 'references.ttl'), `${prefixes}:recXml cit:sourceDigest "${hash}" ; cit:cachePath "references/spec.xml" ;
  cit:canonicalUrl "https://example.org/TR/spec"^^xsd:anyURI ; cit:mediaType "application/xml" ; cit:evaluationCopy true .`);
    writeFileSync(join(ci, 'viz.json'), JSON.stringify({ title: 'XML', modules: { foundational: 'foundational.ttl' } }));
    const cwd = temp();
    const output = join(cwd, 'site', 'index.html');
    const render = (extra: string[]) => run([
      'render', '--config', join(ci, 'viz.json'), '--input-root', ontology,
      '--format', 'html', '-o', output, ...extra,
    ], cwd);
    const local = render([]);
    expect(local.status, local.stderr).toBe(0);
    const html = readFileSync(output, 'utf8');
    expect(html).toContain(section);
    expect(html).toContain(hash);
    expect(html).toContain('"clauseNumber":"3"');
    expect(html).toContain('https://example.org/TR/spec');
    expect(html).toContain("connect-src 'none'");
    expect(html).not.toContain('CitationDecoy');
    expect(html).not.toContain('The cache does not match.');
    const pages = render(['--omit-source-text']);
    expect(pages.status, pages.stderr).toBe(0);
    const published = readFileSync(output, 'utf8');
    expect(published).not.toContain(section);
    expect(published).toContain(hash);
    expect(published).toContain('"clauseNumber":"3"');
    expect(published).toContain('https://example.org/TR/spec');
    expect(published).not.toContain('The cache does not match.');
    const broken = join(ontology, 'clauses.ttl');
    writeFileSync(join(cwd, 'kept.html'), 'previous result');
    writeFileSync(broken, 'not turtle');
    const failed = run([
      'render', '--config', join(ci, 'viz.json'), '--input-root', ontology, '-o', join(cwd, 'kept.html'),
    ], cwd);
    expect(failed.status, failed.stderr).not.toBe(0);
    expect(readFileSync(join(cwd, 'kept.html'), 'utf8')).toBe('previous result');
  }, 40000);
});

describe('input provenance and selection', () => {
  it('retains all defining files and keeps explicit blank labels scoped per module', () => {
    const cwd = temp();
    const a = join(cwd, 'a.ttl'), b = join(cwd, 'b.ttl');
    const prefix = '@prefix : <https://example.org/#>. @prefix owl: <http://www.w3.org/2002/07/owl#>. @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.';
    writeFileSync(a, prefix + ':A a owl:Class; rdfs:subClassOf _:r. _:r a owl:Restriction; owl:onProperty :p; owl:minCardinality 1.');
    writeFileSync(b, prefix + ':A rdfs:label "Shared". _:r a owl:Restriction; owl:onProperty :q; owl:maxCardinality 0.');
    const store = loadStores([a, b]);
    const restrictions = store.subjects('http://www.w3.org/1999/02/22-rdf-syntax-ns#type')
      .filter(t => store.isA(t, 'http://www.w3.org/2002/07/owl#Restriction'));
    expect(new Set(restrictions.map(t => t.value)).size).toBe(2);
    expect(createDiagram(store).nodes[0].files).toEqual([a, b]);
    expect(createDiagram(loadStores([b, a])).nodes.map(n => [n.id, n.name, n.files]))
      .toEqual(createDiagram(store).nodes.map(n => [n.id, n.name, n.files]));
  });

  it('validates configuration shape and honors explicit input roots', () => {
    const cwd = temp();
    const config = join(cwd, 'viz.json');
    writeFileSync(config, '{"modules":{"a":"a.ttl"}}');
    const other = temp();
    expect(resolveInputs([], config, other).files).toEqual([join(other, 'a.ttl')]);
    expect(() => resolveInputs(['a.ttl'], config)).toThrow(/not both/);
    for (const value of [
      { modules: [] }, { modules: { a: '' } }, { modules: { overview: 'a.ttl' } },
      { modules: { a: 'a.ttl' }, views: { a: ['a'] } }, { modules: { a: 'a.ttl' }, unknown: true },
    ]) {
      writeFileSync(config, JSON.stringify(value));
      expect(() => resolveInputs([], config)).toThrow();
    }
  });
});
