import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { resolveInputs } from '../src/config.js';
import { writeOutput } from '../src/output.js';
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
    writeFileSync(join(cwd, 'empty.ttl'), '@prefix : <https://example.org/#>. :a :b :c.');
    writeFileSync(join(cwd, 'viz.json'), '{"modules":{"a":"a.ttl"},"views":{"bad":["missing"]}}');
    const output = join(cwd, 'model.html');
    const failures = [
      ['a.ttl', '--strict'],
      ['bad.ttl'], ['missing.ttl'], ['empty.ttl'],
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
