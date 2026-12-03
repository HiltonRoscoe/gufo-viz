import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { leafMachines, loadEventB, parseEventB } from '../src/eventb/parse.js';
import { translateMachine } from '../src/eventb/classical.js';
import { parseProbDot, probLaunchOptions } from '../src/eventb/prob.js';
import { renderEventBHtml } from '../src/eventb/html.js';
import { simulateDevelopment } from '../src/eventb/simulate.js';
import type { Simulation, SimulationState } from '../src/eventb/types.js';

const example = resolve('examples/eventb/query-processing');
const temporary: string[] = [];
const temp = () => {
  const path = mkdtempSync(join(tmpdir(), 'gufo-viz-eventb-'));
  temporary.push(path);
  return path;
};
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });

function stateWhere(simulation: Simulation, values: Record<string, string>): SimulationState {
  const found = simulation.states.find(state => Object.entries(values).every(([key, value]) => state.values[key] === value));
  expect(found, JSON.stringify(simulation.states)).toBeDefined();
  return found!;
}

describe('Camille parser', () => {
  it('reads the query-processing development, including the gluing invariant', () => {
    const development = loadEventB([example]);
    expect(development.contexts.map(context => context.name)).toEqual(['XQueryProcessing']);
    expect(development.machines.map(machine => machine.name)).toEqual(['QueryProcessing', 'QueryProcessing_errors']);
    expect(leafMachines(development).map(machine => machine.name)).toEqual(['QueryProcessing_errors']);
    const concrete = development.machines[1];
    expect(concrete.refines).toEqual(['QueryProcessing']);
    expect(concrete.sees).toEqual(['XQueryProcessing']);
    expect(concrete.variables).toEqual(['phase', 'staticError']);
    expect(concrete.invariants.map(item => item.formula)).toContain('phase=failed⇔staticError=TRUE');
    expect(concrete.events.map(event => event.name)).toEqual(['INITIALISATION', 'analyze_ok', 'analyze_fail', 'run']);
    expect(concrete.events[1].refines).toEqual(['analyze']);
    expect(concrete.events[1].parameters).toEqual(['q', 'p']);
    const context = development.contexts[0];
    expect(context.sets).toEqual(['Query', 'Processor', 'Phase', 'FeatureCase']);
    expect(context.axioms[0].formula).toBe('partition(Phase,{idle},{analyzed},{failed},{done})');
  });

  it('rejects a component that is not closed', () => {
    expect(() => parseEventB('machine M\nvariables x\n', 'bad.camille')).toThrow(/missing end/);
  });
});

describe('classical B translation', () => {
  it('enumerates partitioned sets and keeps the gluing invariant for ProB', () => {
    const development = loadEventB([example]);
    const abstract = translateMachine(development.machines[0], development);
    expect(abstract.deferred).toEqual(['Query', 'Processor']);
    expect(abstract.source).toContain('phase::{analyzed,failed}');
    const concrete = translateMachine(development.machines[1], development);
    expect(concrete.deferred).toEqual(['Query', 'Processor']);
    expect(concrete.source).toContain('phase=failed <=> staticError=TRUE');
    expect(concrete.source).toContain('phase:=failed');
    expect(concrete.source).not.toContain('partition(');
    expect(concrete.source).toContain('analyze_fail(q,p)');
    expect(concrete.source).not.toContain('INITIALISATION(');
  });

  it('stops before ProB when a formula is outside the simulated subset', () => {
    const dir = temp();
    writeFileSync(join(dir, 'm.camille'), `machine M
variables x
invariants
  @all ∀x·x∈ℕ
events
  event INITIALISATION
  then
  @init x ≔ 0
  end
end
`);
    const development = loadEventB([dir]);
    expect(() => translateMachine(development.machines[0], development)).toThrow(/Unsupported Event-B formula/);
  });
});

describe('ProB state space', () => {
  it('reads a probcli state-space graph', () => {
    const explored = parseProbDot(`digraph visited_states {
0 [label=""];
0 -> 1 [label="INITIALISATION"];
1 [label="phase = idle,staticError = FALSE"];
1 -> 2 [label="analyze_ok(Query1,Processor1)"];
1 -> 3 [label="analyze_fail(Query1,Processor1)"];
2 [label="phase = analyzed,staticError = FALSE"];
2 -> 4 [label="run(Query1)"];
3 [label="phase = failed,staticError = TRUE"];
4 [label="phase = done,staticError = FALSE"];
}
`);
    expect(explored.initial).toBe('1');
    expect(explored.states).toHaveLength(4);
    expect(explored.transitions.map(transition => transition.event)).toEqual(['analyze_ok', 'analyze_fail', 'run']);
    expect(explored.transitions.filter(transition => transition.from === '3')).toEqual([]);
  });

  it('adds the ProB lib directory to the process PATH', () => {
    const dir = temp();
    mkdirSync(join(dir, 'lib'));
    const command = join(dir, 'probcli');
    const options = probLaunchOptions(command);
    const pathKey = Object.keys(options.env).find(key => key.toLowerCase() === 'path');
    expect(pathKey).toBeDefined();
    expect(options.env[pathKey!]?.split(delimiter).slice(0, 2)).toEqual([dir, join(dir, 'lib')]);
    if (process.platform === 'win32') expect(options.cwd).toBe(dir);
    else expect(options.cwd).toBeUndefined();
    expect(probLaunchOptions('probcli').cwd).toBeUndefined();
  });

  it('simulates query processing and steps only through ProB transitions', async () => {
    const development = loadEventB([example]);
    const run = simulateDevelopment(development, { carrierSize: 1, maxStates: 50 });
    expect(run.simulator).toBe('prob');
    expect(run.probVersion).toMatch(/1\.16\.1/);

    const concrete = run.simulations.find(simulation => simulation.machine === 'QueryProcessing_errors')!;
    const idle = stateWhere(concrete, { phase: 'idle', staticError: 'FALSE' });
    const analyzed = stateWhere(concrete, { phase: 'analyzed', staticError: 'FALSE' });
    const failed = stateWhere(concrete, { phase: 'failed', staticError: 'TRUE' });
    const done = stateWhere(concrete, { phase: 'done', staticError: 'FALSE' });
    expect(concrete.initial).toBe(idle.id);
    const eventsFrom = (id: string) => concrete.transitions.filter(transition => transition.from === id).map(transition => transition.event).sort();
    expect(eventsFrom(idle.id)).toEqual(['analyze_fail', 'analyze_ok']);
    expect(concrete.transitions.find(transition => transition.from === idle.id && transition.event === 'analyze_ok')!.to).toBe(analyzed.id);
    expect(concrete.transitions.find(transition => transition.from === idle.id && transition.event === 'analyze_fail')).toMatchObject({
      to: failed.id,
      label: 'analyze_fail(Query1,Processor1)',
    });
    expect(eventsFrom(analyzed.id)).toEqual(['run']);
    expect(concrete.transitions.find(transition => transition.event === 'run')!.to).toBe(done.id);
    expect(eventsFrom(failed.id)).toEqual([]);
    expect(eventsFrom(done.id)).toEqual([]);
    for (const state of concrete.states) {
      expect(state.values.phase === 'failed').toBe(state.values.staticError === 'TRUE');
    }

    const abstract = run.simulations.find(simulation => simulation.machine === 'QueryProcessing')!;
    const abstractIdle = stateWhere(abstract, { phase: 'idle' });
    expect(abstract.transitions.filter(transition => transition.from === abstractIdle.id && transition.event === 'analyze').map(transition => transition.target.phase).sort())
      .toEqual(['analyzed', 'failed']);
    const abstractFailed = stateWhere(abstract, { phase: 'failed' });
    expect(abstract.transitions.some(transition => transition.from === abstractFailed.id && transition.event === 'run')).toBe(false);

    const html = await renderEventBHtml(run, { title: 'Query processing', selected: 'QueryProcessing_errors' });
    expect(html).toContain('Query processing - gufo-viz');
    expect(html).toContain('phase=failed⇔staticError=TRUE');
    expect(html).toContain('analyze_fail');
    expect(html).toContain('addEventListener');
    expect(html).toContain('"simulator"');
    const payload = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)![1]);
    const page = payload.simulations.QueryProcessing_errors;
    expect(page.initial).toBe(idle.id);
    expect(page.transitions.some((transition: { event: string; from: string }) => transition.event === 'run' && transition.from === failed.id)).toBe(false);
    expect(page.svg).toContain('<svg');
  }, 90_000);

  it('rejects an initial state that breaks an invariant', () => {
    const dir = temp();
    writeFileSync(join(dir, 'c.camille'), `context C
sets Colour
constants red green
axioms
  @parts partition(Colour,{red},{green})
end
`);
    writeFileSync(join(dir, 'm.camille'), `machine Bad
sees C
variables light
invariants
  @inv light=green
events
  event INITIALISATION
  then
  @act light ≔ red
  end
end
`);
    expect(() => simulateDevelopment(loadEventB([dir]), { maxStates: 20 })).toThrow(/invariant/i);
  }, 60_000);
});

describe('eventb command', () => {
  const cli = resolve('src/cli.ts');
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
  function run(args: string[], cwd: string) {
    return spawnSync(process.execPath, ['--import', tsx, cli, ...args], {
      cwd, encoding: 'utf8', timeout: 90_000,
    });
  }

  it('writes an interactive simulation of the example', () => {
    const cwd = temp();
    const result = run(['eventb', example, '-o', 'query.html', '--project', 'Query processing'], cwd);
    expect(result.status, result.stderr).toBe(0);
    const html = readFileSync(join(cwd, 'query.html'), 'utf8');
    expect(html).toContain('id="enabled"');
    expect(html).toContain('analyze_fail(Query1,Processor1)');
    expect(html).toContain('No event is enabled');
    const payload = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)![1]);
    const simulation = payload.simulations.QueryProcessing_errors;
    const failed = simulation.states.find((state: { values: Record<string, string> }) => state.values.phase === 'failed');
    expect(failed.values.staticError).toBe('TRUE');
    expect(simulation.transitions.some((transition: { from: string; event: string }) => transition.from === failed.id && transition.event === 'run')).toBe(false);
  }, 90_000);

  it('keeps a file literally named eventb on the legacy JSON path', () => {
    const cwd = temp();
    writeFileSync(join(cwd, 'eventb'), '@prefix : <https://example.org/#>. @prefix owl: <http://www.w3.org/2002/07/owl#>. :A a owl:Class.');
    const result = run(['eventb', '-o', 'model.json', '--package', 'example'], cwd);
    expect(result.status, result.stderr).toBe(0);
    const model = JSON.parse(readFileSync(join(cwd, 'model.json'), 'utf8'));
    expect(model.type).toBe('Project');
    expect(model.model.contents[0].contents[0].name).toBe('A');
  });

  it('leaves previous output intact when the Event-B input cannot be simulated', () => {
    const cwd = temp();
    const output = join(cwd, 'query.html');
    writeFileSync(output, 'previous result');
    const result = run(['eventb', join(cwd, 'missing.camille'), '-o', output], cwd);
    expect(result.status, result.stderr).not.toBe(0);
    expect(result.stderr).toMatch(/gufo-viz:/);
    expect(readFileSync(output, 'utf8')).toBe('previous result');
  });
});
