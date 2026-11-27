#!/usr/bin/env node
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { Command } from 'commander';
import { loadStores, transformGufoToOntouml } from './index.js';
import { resolveInputs } from './config.js';
import { createDiagram, selectView } from './diagram.js';
import { renderSvg } from './render.js';
import { renderHtml } from './html.js';
import { openOutput, writeOutput } from './output.js';

const program = new Command();

program
  .name('gufo-viz')
  .description('Export gUFO Turtle to OntoUML JSON. Use "gufo-viz render --help" for standalone SVG/HTML.')
  .argument('[files...]', 'one or more .ttl files (T-box modules)')
  .option('-o, --output <path>', 'output JSON file path', 'ontouml.json')
  .option('-p, --package <name>', 'OntoUML package name', 'ontology')
  .option('--project <name>', 'OntoUML project name (defaults to package name)')
  .option('--base-iri <iri>', 'base IRI passed to the Turtle parser')
  .action((files: string[], opts) => {
    if (!files || files.length === 0) {
      program.error('no input files provided');
    }
    const project = transformGufoToOntouml(files, {
      packageName: opts.package,
      projectName: opts.project,
      baseIri: opts.baseIri,
    });
    const json = JSON.stringify(project, null, 2);
    writeOutput(opts.output, json + '\n');
    const n = project.model.contents.flatMap((p) => (p.type === 'Package' ? p.contents : [])).length;
    console.log(`Wrote ${opts.output} (${n} package elements from ${files.length} file(s)).`);
  });

const rendering = new Command()
  .name('gufo-viz render')
  .description('Render asserted gUFO T-box axioms locally. No Tonto, Java, server, or extension needed.')
  .argument('[files...]', 'explicit Turtle module files')
  .option('-o, --output <path>', 'output path (defaults to ontology.html or ontology.svg)')
  .option('--format <format>', 'html or svg', 'html')
  .option('--config <path>', 'JSON configuration listing input modules and named views')
  .option('--input-root <path>', 'resolve module paths against this directory')
  .option('--view <name>', 'select a named view (overview by default)')
  .option('--project <name>', 'diagram title')
  .option('--base-iri <iri>', 'base IRI passed to the Turtle parser')
  .option('--strict', 'fail on mapping limitations; never replace existing output on failure')
  .option('--open', 'open saved output in the default browser')
  .action(async (files: string[], opts) => {
    if (!['html', 'svg'].includes(opts.format)) throw new Error('--format must be html or svg.');
    const inputs = resolveInputs(files, opts.config, opts.inputRoot);
    const outputPath = resolve(opts.output ?? `ontology.${opts.format}`);
    const comparable = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
    const protectedPaths = [...inputs.files, ...(opts.config ? [resolve(opts.config)] : [])];
    if (protectedPaths.some(path => comparable(path) === comparable(outputPath))) {
      throw new Error('Output must not overwrite an input ontology or configuration.');
    }
    const title = opts.project ?? inputs.title;
    const diagram = createDiagram(loadStores(inputs.files, opts.baseIri), title);
    for (const d of diagram.diagnostics) {
      console.error(`${d.severity} ${d.code}: ${d.iri}: ${d.message}${d.files.length ? ` [${d.files.join(', ')}]` : ''}`);
    }
    if (diagram.diagnostics.some(d => d.severity === 'error')) throw new Error('Invalid ontology bounds; no diagram written.');
    if (opts.strict && diagram.diagnostics.length) throw new Error('Strict mode: mapping limitations found; no diagram written.');
    const viewNames = ['overview', ...inputs.views.map(v => v.name)];
    const requested = opts.view ?? 'overview';
    if (!viewNames.includes(requested)) throw new Error(`Unknown view ${requested}. Available: ${viewNames.join(', ')}.`);
    const names = opts.format === 'html' && !opts.view ? viewNames : [requested];
    const views = [];
    for (const name of names) {
      const view = name === 'overview' ? diagram : selectView(diagram, inputs.views.find(v => v.name === name)!.files);
      views.push({ name, diagram: view, svg: await renderSvg(view) });
    }
    const content = opts.format === 'svg' ? views[0].svg : renderHtml(title, views);
    const output = writeOutput(outputPath, content + '\n');
    console.log(`Wrote ${output} (${views.length} view(s), ${views[0].diagram.nodes.length} classes in ${views[0].name}, ${diagram.diagnostics.length} limitation(s)).`);
    if (opts.open) {
      try {
        await openOutput(output);
      } catch (error) {
        throw new Error(`Diagram saved at ${output}, but browser launch failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  });

try {
  const args = process.argv.slice(2);
  // An existing legacy input literally named "render" keeps its original meaning.
  if (args[0] === 'render' && !(existsSync(resolve('render')) && statSync(resolve('render')).isFile())) {
    await rendering.parseAsync(args.slice(1), { from: 'user' });
  } else {
    await program.parseAsync(args, { from: 'user' });
  }
} catch (error) {
  console.error(`gufo-viz: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
