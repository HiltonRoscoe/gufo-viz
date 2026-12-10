#!/usr/bin/env node
import { existsSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { Command } from 'commander';
import { loadStores, transformGufoToOntouml } from './index.js';
import { resolveInputs } from './config.js';
import { createDiagram, selectView } from './diagram.js';
import { renderSvg } from './render.js';
import { renderHtml } from './html.js';
import { leafMachines, loadEventB } from './eventb/parse.js';
import { renderEventBHtml } from './eventb/html.js';
import { simulateDevelopment } from './eventb/simulate.js';
import { openOutput, writeOutput } from './output.js';
import { annotateSources } from './source.js';

const program = new Command();

program
  .name('gufo-viz')
  .description('Export gUFO Turtle to OntoUML JSON. Use "gufo-viz render --help" for SVG/HTML, or "gufo-viz eventb --help" to simulate an Event-B model.')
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
  .option('--cache-root <path>', 'repository root for citation cache paths (parent of the input root by default)')
  .option('--omit-source-text', 'omit located section text from the HTML (pages artifact)')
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
    const store = loadStores(inputs.files, opts.baseIri);
    const diagram = createDiagram(store, title);
    if (diagram.nodes.length === 0) {
      console.log('No domain classes; nothing to draw.');
      return;
    }
    for (const d of diagram.diagnostics) {
      console.error(`${d.severity} ${d.code}: ${d.iri}: ${d.message}${d.files.length ? ` [${d.files.join(', ')}]` : ''}`);
    }
    if (diagram.diagnostics.some(d => d.severity === 'error')) throw new Error('Invalid ontology bounds; no diagram written.');
    if (opts.strict && diagram.diagnostics.length) throw new Error('Strict mode: mapping limitations found; no diagram written.');
    const inputRoot = opts.inputRoot
      ? resolve(opts.inputRoot)
      : opts.config
        ? dirname(resolve(opts.config))
        : singleDirectory(inputs.files);
    const cacheRoot = opts.cacheRoot ? resolve(opts.cacheRoot) : inputRoot ? dirname(inputRoot) : undefined;
    const traced = opts.format === 'html'
      ? annotateSources(diagram, store, {
        ...(inputRoot ? { inputRoot } : {}),
        ...(cacheRoot ? { cacheRoot } : {}),
        omitSourceText: Boolean(opts.omitSourceText),
      })
      : diagram;
    const viewNames = ['overview', ...inputs.views.map(v => v.name)];
    const requested = opts.view ?? 'overview';
    if (!viewNames.includes(requested)) throw new Error(`Unknown view ${requested}. Available: ${viewNames.join(', ')}.`);
    const names = opts.format === 'html' && !opts.view ? viewNames : [requested];
    const views = [];
    for (const name of names) {
      const view = name === 'overview' ? traced : selectView(traced, inputs.views.find(v => v.name === name)!.files);
      if (!view) {
        console.log(`Skipped view ${name}: no domain classes defined in its modules.`);
        continue;
      }
      views.push({ name, diagram: view, svg: await renderSvg(view) });
    }
    if (views.length === 0) {
      console.log(`Selected view ${requested} defines no domain classes; nothing to draw.`);
      return;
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

const eventb = new Command()
  .name('eventb')
  .description('Show a Camille Event-B development and simulate its machines with ProB.')
  .argument('[inputs...]', 'Camille files or a directory of .camille files')
  .option('-o, --output <path>', 'output path (eventb.html or eventb.json by default)')
  .option('--format <format>', 'html or json', 'html')
  .option('--machine <name>', 'machine selected when the viewer opens')
  .option('--project <name>', 'page title')
  .option('--carrier-size <n>', 'elements ProB gives each bare carrier set', '1')
  .option('--max-states <n>', 'maximum states ProB may explore in one machine', '500')
  .option('--probcli <path>', 'probcli executable (defaults to PROBCLI, then probcli on PATH)')
  .option('--open', 'open saved output in the default browser')
  .action(async (inputs: string[], opts) => {
    if (!inputs || inputs.length === 0) throw new Error('no Event-B files provided');
    if (!['html', 'json'].includes(opts.format)) throw new Error('--format must be html or json.');
    const carrierSize = Number(opts.carrierSize);
    const maxStates = Number(opts.maxStates);
    if (!Number.isInteger(carrierSize) || String(carrierSize) !== String(opts.carrierSize)) {
      throw new Error('--carrier-size must be an integer.');
    }
    if (!Number.isInteger(maxStates) || String(maxStates) !== String(opts.maxStates)) {
      throw new Error('--max-states must be an integer.');
    }
    const outputPath = resolve(opts.output ?? (opts.format === 'json' ? 'eventb.json' : 'eventb.html'));
    const comparable = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path;
    const development = loadEventB(inputs);
    const inputPaths = [...development.contexts, ...development.machines].map(component => resolve(component.file));
    if (inputPaths.some(path => comparable(path) === comparable(outputPath))) {
      throw new Error('Output must not overwrite an Event-B source file.');
    }
    const known = new Set(development.machines.map(machine => machine.name));
    const selected = opts.machine ?? leafMachines(development).at(-1)!.name;
    if (!known.has(selected)) throw new Error(`Unknown machine ${selected}. Available: ${[...known].join(', ')}.`);
    const run = simulateDevelopment(development, {
      carrierSize,
      maxStates,
      ...(opts.probcli ? { probcli: opts.probcli } : {}),
    });
    const title = opts.project ?? (inputs.length === 1 ? basename(resolve(inputs[0])) : selected);
    const content = opts.format === 'json'
      ? JSON.stringify(run, null, 2)
      : await renderEventBHtml(run, { title, selected });
    const output = writeOutput(outputPath, content + '\n');
    const simulation = run.simulations.find(item => item.machine === selected)!;
    console.log(`Wrote ${output} (${run.probVersion}; ${selected}: ${simulation.states.length} states, ${simulation.transitions.length} transitions).`);
    if (opts.open) {
      try {
        await openOutput(output);
      } catch (error) {
        throw new Error(`Simulation saved at ${output}, but browser launch failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  });

function singleDirectory(files: string[]): string | undefined {
  const dirs = new Set(files.map(file => dirname(file)));
  return dirs.size === 1 ? [...dirs][0] : undefined;
}

try {
  const args = process.argv.slice(2);
  const literalFile = (name: string) => existsSync(resolve(name)) && statSync(resolve(name)).isFile();
  // An existing legacy input literally named "render" or "eventb" keeps its original meaning.
  if (args[0] === 'eventb' && !literalFile('eventb')) {
    await eventb.parseAsync(args.slice(1), { from: 'user' });
  } else if (args[0] === 'render' && !literalFile('render')) {
    await rendering.parseAsync(args.slice(1), { from: 'user' });
  } else {
    await program.parseAsync(args, { from: 'user' });
  }
} catch (error) {
  console.error(`gufo-viz: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
