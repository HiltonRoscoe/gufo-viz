import { createHash } from 'node:crypto';
import type { Diagram } from './diagram.js';
import { escapeHtml } from './render.js';

export interface RenderedView {
  name: string;
  diagram: Diagram;
  svg: string;
}

const script = String.raw`
'use strict';
const data = JSON.parse(document.getElementById('data').textContent);
const canvas = document.getElementById('canvas');
const viewSelect = document.getElementById('views');
const search = document.getElementById('search');
const results = document.getElementById('results');
const details = document.getElementById('details');
const status = document.getElementById('status');
let current, svg, initial, selected, drag, dragStart;
const button = (label, action) => {
  const b = document.createElement('button');
  b.textContent = label;
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
};
const field = (name, value, className) => {
  const label = document.createElement('strong');
  label.textContent = name;
  const content = document.createElement('p');
  content.textContent = value;
  if (className) content.className = className;
  details.append(label, content);
};
const linkField = (name, value) => {
  const label = document.createElement('strong');
  label.textContent = name;
  const content = document.createElement('p');
  let href = '';
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') href = url.href;
  } catch {
    href = '';
  }
  if (!href) content.textContent = value;
  else {
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.rel = 'noreferrer noopener';
    anchor.target = '_blank';
    anchor.textContent = value;
    content.append(anchor);
  }
  details.append(label, content);
};
function showDetails(item) {
  if (selected) selected.classList.remove('selected');
  selected = document.getElementById(item.id);
  if (selected) selected.classList.add('selected');
  details.replaceChildren();
  field('Name', item.name || item.kind || 'Generalization set');
  field('IRI', item.iri);
  if ('unavailable' in item) {
    field('Definition', item.unavailable ? 'Not loaded; boundary stub' : item.external ? 'Defined outside this view' : 'In this view');
    field('Stereotype', item.stereotype || 'Not asserted');
    if (item.restrictedTo.length) field('Restricted to', item.restrictedTo.join(', '));
    if (item.isPowertype) field('Higher order', 'Powertype, order 2');
  }
  if (item.kind === 'relation') {
    const nodeName = id => current.diagram.nodes.find(n => n.id === id).name;
    field('Direction', nodeName(item.source) + ' -> ' + nodeName(item.target));
    field('Target multiplicity', item.targetCardinality.value + (item.targetCardinality.declared ? ' (asserted bound)' : ' (display default, not asserted)'));
    field('Source multiplicity', item.sourceCardinality.value + ' (display default, not asserted)');
  }
  if ('specifics' in item) {
    const nodeName = id => current.diagram.nodes.find(n => n.id === id).name;
    field('Set', (item.disjoint ? 'disjoint' : 'overlapping') + ', ' + (item.complete ? 'complete' : 'incomplete'));
    field('General', nodeName(item.general));
    field('Specifics', item.specifics.map(nodeName).join(', '));
    if (item.categorizers.length) field('Categorizer', item.categorizers.map(nodeName).join(', '));
  }
  if (item.clause) {
    field('Clause', item.clause.clauseNumber);
    if (item.clause.locator) field('Locator', item.clause.locator);
    if (item.clause.digest) field('Digest', item.clause.digest);
    if (item.clause.cachePath) field('Cache path', item.clause.cachePath);
    if (item.clause.canonicalUrl) linkField('Canonical URL', item.clause.canonicalUrl);
    if (item.clause.note) field('Source cache', item.clause.note);
    if (item.clause.section) field('Section', item.clause.section, 'section');
  }
  field('Source files', item.files.join('\n') || 'Unavailable');
}
function setBox(box) {
  svg.setAttribute('viewBox', [box.x, box.y, box.width, box.height].join(' '));
}
function point(event) {
  const p = svg.createSVGPoint();
  p.x = event.clientX; p.y = event.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
function zoom(factor, center) {
  const box = svg.viewBox.baseVal;
  const width = box.width / factor, height = box.height / factor;
  if (width < initial.width / 80 || width > initial.width * 4) return;
  const x = center ? center.x : box.x + box.width / 2;
  const y = center ? center.y : box.y + box.height / 2;
  setBox({ x: x - (x - box.x) / factor, y: y - (y - box.y) / factor, width, height });
}
function focus(item) {
  drag = undefined;
  showDetails(item);
  if (!selected) return;
  const bounds = selected.getBBox();
  // Map the element's box into the svg's viewBox coordinates through screen space.
  const transform = svg.getScreenCTM().inverse().multiply(selected.getScreenCTM());
  const corners = [[bounds.x, bounds.y], [bounds.x + bounds.width, bounds.y + bounds.height]].map(([x, y]) => {
    const p = svg.createSVGPoint();
    p.x = x; p.y = y;
    return p.matrixTransform(transform);
  });
  const x0 = Math.min(corners[0].x, corners[1].x), x1 = Math.max(corners[0].x, corners[1].x);
  const y0 = Math.min(corners[0].y, corners[1].y), y1 = Math.max(corners[0].y, corners[1].y);
  const width = Math.max(x1 - x0 + 200, 450), height = Math.max(y1 - y0 + 200, 300);
  setBox({ x: (x0 + x1) / 2 - width / 2, y: (y0 + y1) / 2 - height / 2, width, height });
}
function updateSearch() {
  results.replaceChildren();
  const query = search.value.trim().toLocaleLowerCase();
  if (!query) return;
  const matches = current.diagram.nodes.filter(n => (n.name + ' ' + n.iri).toLocaleLowerCase().includes(query));
  for (const item of matches) {
    const b = button(item.name + (item.external ? ' (boundary)' : ''), () => focus(item));
    b.title = item.iri;
    results.append(b);
  }
  if (!matches.length) results.textContent = 'No matching classes in this view.';
}
function loadView(name) {
  current = data.views.find(v => v.name === name);
  canvas.innerHTML = current.svg;
  svg = canvas.querySelector('svg');
  svg.removeAttribute('width'); svg.removeAttribute('height');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', current.name + ' ontology diagram');
  const b = svg.viewBox.baseVal;
  initial = { x: b.x, y: b.y, width: b.width, height: b.height };
  selected = undefined; drag = undefined;
  details.textContent = 'Select a class, relation or generalization set to inspect its identity, clause, and source files.';
  const d = current.diagram;
  status.textContent = d.nodes.length + ' classes / ' + d.edges.filter(e => e.kind === 'relation').length + ' relations / ' + d.gensets.length + ' sets';
  document.getElementById('limitations-count').textContent = d.diagnostics.length + ' limitations';
  const limitations = document.getElementById('limitations');
  limitations.replaceChildren();
  for (const diagnostic of d.diagnostics) {
    const li = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = diagnostic.code + ' [' + diagnostic.severity + ']';
    const p = document.createElement('p');
    p.textContent = diagnostic.message + '\n' + diagnostic.iri + '\n' + diagnostic.files.join('\n');
    li.append(heading, p); limitations.append(li);
  }
  if (!d.diagnostics.length) limitations.textContent = 'No mapping limitations reported for these inputs. This is an asserted T-box view, not a reasoner result.';
  svg.addEventListener('click', event => {
    const items = [...d.nodes, ...d.edges, ...d.gensets];
    // Graphviz wraps linked elements in an <a> group whose id is prefixed with "a_".
    for (let group = event.target.closest('g[id]'); group; group = group.parentElement && group.parentElement.closest('g[id]')) {
      const item = items.find(n => n.id === group.id);
      if (item) { showDetails(item); return; }
    }
  });
  svg.addEventListener('wheel', event => {
    event.preventDefault(); zoom(event.deltaY < 0 ? 1.2 : 1 / 1.2, point(event));
  }, { passive: false });
  svg.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    drag = point(event);
    dragStart = { x: event.clientX, y: event.clientY };
  });
  svg.addEventListener('pointermove', event => {
    if (event.buttons !== 1) { drag = undefined; return; }
    if (!drag) return;
    // Capture only after real movement so plain clicks still reach the clicked element.
    if (!svg.hasPointerCapture(event.pointerId)) {
      if (Math.hypot(event.clientX - dragStart.x, event.clientY - dragStart.y) < 4) return;
      svg.setPointerCapture(event.pointerId);
      drag = point({ clientX: dragStart.x, clientY: dragStart.y });
    }
    const p = point(event), b = svg.viewBox.baseVal;
    setBox({ x: b.x + drag.x - p.x, y: b.y + drag.y - p.y, width: b.width, height: b.height });
  });
  const end = () => { drag = undefined; };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('lostpointercapture', end);
  updateSearch();
}
for (const view of data.views) {
  const option = document.createElement('option');
  option.value = view.name; option.textContent = view.name;
  viewSelect.append(option);
}
viewSelect.value = data.views[0].name;
viewSelect.addEventListener('change', () => loadView(viewSelect.value));
search.addEventListener('input', updateSearch);
document.getElementById('zoom-in').addEventListener('click', () => zoom(1.3));
document.getElementById('zoom-out').addEventListener('click', () => zoom(1 / 1.3));
document.getElementById('reset').addEventListener('click', () => setBox(initial));
document.getElementById('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([current.svg], { type: 'image/svg+xml' }));
  const a = document.createElement('a');
  a.href = url; a.download = 'ontology.svg'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
loadView(viewSelect.value);
`;

export function renderHtml(title: string, views: RenderedView[]): string {
  if (views.length === 0) throw new Error('HTML requires at least one view.');
  const data = JSON.stringify({ views }).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const hash = createHash('sha256').update(script).digest('base64');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>${escapeHtml(title)} - gufo-viz</title>
<style>
:root{font-family:system-ui,Segoe UI,sans-serif;color:#243247;background:#f6f7f9}
*{box-sizing:border-box}body{margin:0;height:100vh;display:flex;flex-direction:column}
header{padding:16px 22px;background:#fff;border-bottom:1px solid #dce2e9;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
h1{font-size:20px;margin:0}header small{color:#64748b}label{font-size:13px;font-weight:600}
button,select,input{font:inherit;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:inherit;padding:7px 10px}
button{cursor:pointer}button:hover{background:#edf3fa}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #3267b1}
main{display:grid;grid-template-columns:minmax(0,1fr) 340px;min-height:0;flex:1}
.workspace{position:relative;min-height:0;overflow:hidden;background:#fff;background-image:radial-gradient(#dbe2ec 1px,transparent 1px);background-size:20px 20px}
.tools{position:absolute;top:14px;left:14px;z-index:1;display:flex;gap:5px}
#canvas{width:100%;height:100%}#canvas svg{width:100%;height:100%;touch-action:none;cursor:grab}
#canvas svg:active{cursor:grabbing}.node,.edge{cursor:pointer}
.selected polygon,.selected path,.selected ellipse{stroke:#d06b16!important;stroke-width:3px!important}
aside{overflow:auto;border-left:1px solid #dce2e9;background:#fafbfd;padding:20px;font-size:13px}
aside h2{font-size:14px;margin:22px 0 10px;text-transform:uppercase;letter-spacing:.05em;color:#475569}
#search{width:100%;margin-top:8px}#results{display:grid;gap:5px;max-height:230px;overflow:auto;margin-top:8px}
#results button{text-align:left;font-size:12px}#details p,#limitations p{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5;margin:5px 0 14px}
#details a{color:#3267b1}#details .section{max-height:240px;overflow:auto}
details{border-top:1px solid #dce2e9;margin-top:20px;padding-top:16px}summary{cursor:pointer;font-weight:600}
#limitations{padding-left:18px}#limitations li{margin-top:18px}.legend{font-size:12px;line-height:1.7;color:#64748b}
footer{padding:8px 22px;border-top:1px solid #dce2e9;font-size:12px;background:#fff;color:#64748b}
@media(max-width:760px){main{grid-template-columns:minmax(0,1fr) 260px}header{padding:12px}h1{font-size:16px}}
</style>
</head>
<body>
<header><h1>${escapeHtml(title)}</h1><small>gUFO / asserted T-box</small>
<label for="views">View</label><select id="views"></select><small id="status"></small></header>
<main><section class="workspace" aria-label="Diagram canvas">
<nav class="tools" aria-label="Diagram controls"><button id="zoom-in" aria-label="Zoom in">+</button><button id="zoom-out" aria-label="Zoom out">-</button><button id="reset">Fit diagram</button><button id="download">Save SVG</button></nav>
<div id="canvas"></div></section>
<aside><label for="search">Find a class or IRI</label><input id="search" type="search" placeholder="Search this view..." autocomplete="off"><div id="results" aria-live="polite"></div>
<h2>Selection</h2><div id="details"></div>
<h2>Notation</h2><div class="legend">Boxes: classes and stereotypes.<br>Hollow triangle: specialization, pointing to the general class.<br>Dotted note: generalization-set membership.<br>Dashed arrow: categorization.<br>Grey boxes: boundary references; unloaded definitions are labeled.<br>Multiplicity marked "(default)" is not an asserted OWL bound.<br>Drag to pan. Scroll or use +/- to zoom.</div>
<details><summary id="limitations-count">Limitations</summary><ul id="limitations"></ul></details>
</aside></main>
<footer>Local rendering. No network requests. Turtle remains the source of truth; this view does not perform reasoning.</footer>
<noscript>Enable JavaScript to view the embedded diagrams, or generate standalone SVG with --format svg.</noscript>
<script id="data" type="application/json">${data}</script>
<script>${script}</script>
</body></html>`;
}
