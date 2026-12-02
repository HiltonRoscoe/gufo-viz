import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { escapeHtml, renderDot } from '../render.js';
import type { Development, EventBContext, EventBEvent, EventBMachine, LabeledFormula, Simulation, SimulationRun } from './types.js';

export interface EventBPageOptions {
  title: string;
  selected: string;
}

const quote = (value: string) => JSON.stringify(value);

function stateSpaceDot(simulation: Simulation): string {
  const terminal = new Set(simulation.states.map(state => state.id));
  for (const transition of simulation.transitions) terminal.delete(transition.from);
  const lines = [
    'digraph states {',
    'graph [rankdir=LR, bgcolor="transparent", pad=0.4, nodesep=0.45, ranksep=0.85];',
    'node [shape=box, style="filled,rounded", fontname="Arial", fontsize=12, color="#334155"];',
    'edge [fontname="Arial", fontsize=11, color="#3267b1", fontcolor="#243247"];',
  ];
  for (const state of simulation.states) {
    const fill = state.id === simulation.initial ? '#e8f6ee' : terminal.has(state.id) ? '#fff6e8' : '#f5faff';
    const label = Object.entries(state.values).map(([name, value]) => `${name} = ${value}`).join('\n');
    const id = `s${state.id}`;
    lines.push(`${quote(id)} [id=${quote(id)}, label=${quote(label)}, fillcolor=${quote(fill)}];`);
  }
  for (const transition of simulation.transitions) {
    const duplicates = simulation.transitions.filter(item => item.from === transition.from && item.event === transition.event);
    const outcome = Object.entries(transition.target).map(([name, value]) => `${name}=${value}`).join(', ');
    const label = duplicates.length > 1 ? `${transition.event} → ${outcome}` : transition.event;
    lines.push(`${quote(`s${transition.from}`)} -> ${quote(`s${transition.to}`)} [label=${quote(label)}];`);
  }
  lines.push('}');
  return lines.join('\n');
}

function formulaItem(item: LabeledFormula): string {
  return `<li><code>${escapeHtml(item.formula)}</code> <span>${escapeHtml(item.label)}</span></li>`;
}

function eventCard(machine: string, event: EventBEvent): string {
  const refines = event.refines.length ? ` <small>refines ${escapeHtml(event.refines.join(', '))}</small>` : '';
  const convergence = event.convergence ? ` <small>${escapeHtml(event.convergence)}</small>` : '';
  const parameters = event.parameters.length ? `<p class="any">any ${escapeHtml(event.parameters.join(', '))}</p>` : '';
  const section = (title: string, items: LabeledFormula[]) => items.length
    ? `<h6>${title}</h6><ul class="formulas">${items.map(formulaItem).join('')}</ul>`
    : '';
  return `<section class="event" data-machine="${escapeHtml(machine)}" data-event="${escapeHtml(event.name)}">
<h5>${escapeHtml(event.name)}${refines}${convergence}</h5>${parameters}
${section('Guards', event.guards)}${section('Witnesses', event.witnesses)}${section('Actions', event.actions)}
</section>`;
}

function contextCard(context: EventBContext): string {
  const chips = (names: string[]) => names.length ? `<ul class="chips">${names.map(name => `<li>${escapeHtml(name)}</li>`).join('')}</ul>` : '<p class="empty">None</p>';
  return `<article class="component context">
<header><h3>${escapeHtml(context.name)}</h3><p>context${context.extends.length ? ` · extends ${escapeHtml(context.extends.join(', '))}` : ''} · ${escapeHtml(basename(context.file))}</p></header>
<h4>Sets</h4>${chips(context.sets)}
<h4>Constants</h4>${chips(context.constants)}
<h4>Axioms</h4><ul class="formulas">${context.axioms.map(formulaItem).join('') || '<li class="empty">None</li>'}</ul>
</article>`;
}

function machineCard(machine: EventBMachine, selected: boolean): string {
  const relation = [
    machine.refines.length ? `refines ${machine.refines.join(', ')}` : '',
    machine.sees.length ? `sees ${machine.sees.join(', ')}` : '',
    basename(machine.file),
  ].filter(Boolean).join(' · ');
  const chips = machine.variables.length
    ? `<ul class="chips">${machine.variables.map(name => `<li>${escapeHtml(name)}</li>`).join('')}</ul>`
    : '<p class="empty">None</p>';
  return `<article class="component machine${selected ? ' selected' : ''}" data-machine="${escapeHtml(machine.name)}">
<header><h3>${escapeHtml(machine.name)}</h3><p>machine · ${escapeHtml(relation)}</p></header>
<h4>Variables</h4>${chips}
<h4>Invariants</h4><ul class="formulas">${machine.invariants.map(formulaItem).join('') || '<li class="empty">None</li>'}</ul>
${machine.variant ? `<h4>Variant</h4><p><code>${escapeHtml(machine.variant)}</code></p>` : ''}
<h4>Events</h4><div class="events">${machine.events.map(event => eventCard(machine.name, event)).join('')}</div>
</article>`;
}

function modelHtml(development: Development, selected: string): string {
  return `${development.contexts.map(contextCard).join('')}${development.machines.map(machine => machineCard(machine, machine.name === selected)).join('')}`;
}

const script = String.raw`
'use strict';
const data = JSON.parse(document.getElementById('data').textContent);
const machineSelect = document.getElementById('machine');
const space = document.getElementById('space');
const values = document.getElementById('values');
const enabled = document.getElementById('enabled');
const traceList = document.getElementById('trace');
const status = document.getElementById('sim-status');
const back = document.getElementById('back');
const restart = document.getElementById('restart');
let machineName = machineSelect.value;
let sim = data.simulations[machineName];
let stateId = sim.initial;
let trace = [];
let shown = '';

function caption(choice) {
  const same = sim.transitions.filter(function (item) {
    return item.from === stateId && item.label === choice.label;
  });
  if (same.length < 2) return choice.label;
  const parts = [];
  for (const name in choice.target) parts.push(name + ' = ' + choice.target[name]);
  return choice.label + ' -> ' + parts.join(', ');
}
function current() {
  return sim.states.find(function (state) { return state.id === stateId; });
}
function render() {
  if (shown !== machineName) {
    space.innerHTML = sim.svg;
    const svg = space.querySelector('svg');
    if (svg) {
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', machineName + ' state space');
    }
    shown = machineName;
    const cards = document.querySelectorAll('[data-machine]');
    for (const card of cards) card.classList.toggle('selected', card.getAttribute('data-machine') === machineName);
  }
  const state = current();
  values.replaceChildren();
  const names = Object.keys(state.values);
  for (const name of names) {
    const term = document.createElement('dt');
    term.textContent = name;
    const definition = document.createElement('dd');
    definition.textContent = state.values[name];
    values.append(term, definition);
  }
  const choices = sim.transitions.filter(function (item) { return item.from === stateId; });
  enabled.replaceChildren();
  if (!choices.length) {
    const note = document.createElement('p');
    note.className = 'empty';
    note.textContent = 'No event is enabled. This state is terminal.';
    enabled.append(note);
  } else {
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = caption(choice);
      button.addEventListener('click', function () {
        trace.push({ state: stateId, label: caption(choice), event: choice.event });
        stateId = choice.to;
        render();
      });
      enabled.append(button);
    }
  }
  traceList.replaceChildren();
  const start = document.createElement('li');
  start.textContent = 'Initial state';
  traceList.append(start);
  for (const step of trace) {
    const item = document.createElement('li');
    item.textContent = step.label;
    traceList.append(item);
  }
  const last = trace[trace.length - 1];
  const events = document.querySelectorAll('.event');
  for (const event of events) {
    const firing = last && event.getAttribute('data-machine') === machineName && event.getAttribute('data-event') === last.event;
    event.classList.toggle('firing', Boolean(firing));
  }
  const marked = document.querySelectorAll('#space .current');
  for (const node of marked) node.classList.remove('current');
  const node = document.getElementById('s' + stateId);
  if (node) node.classList.add('current');
  back.disabled = trace.length === 0;
  status.textContent = sim.states.length + ' states, ' + sim.transitions.length + ' transitions';
}
machineSelect.addEventListener('change', function () {
  machineName = machineSelect.value;
  sim = data.simulations[machineName];
  stateId = sim.initial;
  trace = [];
  shown = '';
  render();
});
back.addEventListener('click', function () {
  const previous = trace.pop();
  if (!previous) return;
  stateId = previous.state;
  render();
});
restart.addEventListener('click', function () {
  stateId = sim.initial;
  trace = [];
  render();
});
render();
`;

function jsonScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** Offline page: the Camille model, plus a stepper over the ProB state space. */
export async function renderEventBHtml(run: SimulationRun, options: EventBPageOptions): Promise<string> {
  const simulation = run.simulations.find(item => item.machine === options.selected);
  if (!simulation) throw new Error(`No simulation for machine ${options.selected}.`);
  const simulations: Record<string, Simulation & { svg: string }> = {};
  for (const item of run.simulations) {
    simulations[item.machine] = { ...item, svg: await renderDot(stateSpaceDot(item)) };
  }
  const payload = {
    simulator: run.simulator,
    selected: options.selected,
    probVersion: run.probVersion,
    carrierSize: run.carrierSize,
    simulations,
  };
  const hash = createHash('sha256').update(script).digest('base64');
  const optionsHtml = run.simulations.map(item => {
    const selected = item.machine === options.selected ? ' selected' : '';
    return `<option value="${escapeHtml(item.machine)}"${selected}>${escapeHtml(item.machine)}</option>`;
  }).join('');
  const initial = simulation.states.find(state => state.id === simulation.initial);
  const initialValues = initial
    ? Object.entries(initial.values).map(([name, value]) => `<dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd>`).join('')
    : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(options.title)} - gufo-viz</title>
<style>
:root{font-family:system-ui,Segoe UI,sans-serif;color:#243247;background:#f6f7f9}
*{box-sizing:border-box}body{margin:0;min-height:100vh}
header{padding:16px 22px;background:#fff;border-bottom:1px solid #dce2e9;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
h1{font-size:20px;margin:0}header p{margin:0;color:#64748b;font-size:13px}
label{font-size:13px;font-weight:600}
button,select{font:inherit;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:inherit;padding:7px 10px}
button{cursor:pointer}button:hover{background:#edf3fa}button:disabled{cursor:default;opacity:.45}
button:focus-visible,select:focus-visible{outline:2px solid #3267b1}
main{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(320px,.9fr);gap:0;align-items:start}
.model,.simulation{padding:18px 22px}
.model{border-right:1px solid #dce2e9}
.component{background:#fff;border:1px solid #dce2e9;border-radius:10px;padding:14px 16px;margin-bottom:14px}
.component.selected,.event.firing{border-color:#d06b16;box-shadow:inset 3px 0 0 #d06b16}
.component h3,.event h5{margin:0 0 4px;font-size:16px}
.component header p,.any,small{color:#64748b}
h4,h6{margin:14px 0 6px;font-size:11px;letter-spacing:.05em;text-transform:uppercase;color:#475569}
.chips{display:flex;flex-wrap:wrap;gap:6px;padding:0;margin:0;list-style:none}
.chips li{background:#f5faff;border:1px solid #d5e3f5;border-radius:999px;padding:3px 8px;font-size:12px}
.formulas{list-style:none;padding:0;margin:0}
.formulas li{margin:6px 0}
code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12.5px;background:#f4f7fb;border-radius:4px;padding:2px 4px;white-space:pre-wrap}
.formulas span{color:#64748b;font-size:12px;margin-left:6px}
.events{display:grid;gap:8px}
.event{border:1px solid #e2e8f0;border-radius:8px;padding:10px 12px;background:#fff}
.empty{color:#64748b;font-size:13px}
#space{background:#fff;border:1px solid #dce2e9;border-radius:10px;padding:8px;overflow:auto}
#space svg{width:100%;height:auto}
#space .current > polygon,#space .current > path,#space .current > ellipse{stroke:#d06b16!important;stroke-width:3px!important}
#values{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin:8px 0 14px}
#values dt{font-weight:650}#values dd{margin:0;font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
#enabled{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 14px}
#trace{margin:8px 0 0;padding-left:18px}#trace li{margin:3px 0}
.controls{display:flex;gap:8px;margin:8px 0}
footer{padding:10px 22px;border-top:1px solid #dce2e9;font-size:12px;color:#64748b;background:#fff}
@media(max-width:860px){main{grid-template-columns:1fr}.model{border-right:0;border-bottom:1px solid #dce2e9}}
</style>
</head>
<body>
<header>
<h1>${escapeHtml(options.title)}</h1>
<label for="machine">Machine</label><select id="machine">${optionsHtml}</select>
<p id="sim-status"></p>
</header>
<main>
<section class="model" aria-label="Event-B model">${modelHtml(run.development, options.selected)}</section>
<section class="simulation" aria-label="ProB simulation">
<h2>Simulation</h2>
<div id="space"></div>
<h3>State</h3>
<dl id="values">${initialValues}</dl>
<h3>Enabled events</h3>
<div id="enabled"></div>
<div class="controls"><button id="back" type="button">Back</button><button id="restart" type="button">Restart</button></div>
<h3>Trace</h3>
<ol id="trace"><li>Initial state</li></ol>
</section>
</main>
<footer>Simulation by ${escapeHtml(run.probVersion)}. probcli explored each machine from a classical B translation of the Camille source. Bare carrier sets have ${run.carrierSize} element(s). Choosing an enabled event follows a transition ProB computed.</footer>
<noscript>Enable JavaScript to step through the ProB state space. The model above is the Camille source.</noscript>
<script id="data" type="application/json">${jsonScript(payload)}</script>
<script>${script}</script>
</body>
</html>`;
}
