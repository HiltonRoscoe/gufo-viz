import { instance } from '@viz-js/viz';
import type { Diagram, DiagramNode } from './diagram.js';

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]!);
}

const quote = (value: string) => JSON.stringify(value);
const stereo = (value: string) => `${String.fromCharCode(171)}${value}${String.fromCharCode(187)}`;

function nodeLabel(node: DiagramNode): string {
  const header = [
    node.stereotype ? escapeHtml(stereo(node.stereotype)) : '',
    `<B>${escapeHtml(node.name)}</B>`,
    node.isPowertype ? 'powertype (order 2)' : '',
    node.unavailable ? 'unloaded definition' : node.external ? 'boundary reference' : '',
  ].filter(Boolean).join('<BR/>');
  const literals = node.literals.length ? `<TR><TD ALIGN="LEFT">${node.literals.map(escapeHtml).join('<BR ALIGN="LEFT"/>')}</TD></TR>` : '';
  return `<TABLE BORDER="1" CELLBORDER="0" CELLSPACING="0" CELLPADDING="9"><TR><TD>${header}</TD></TR>${literals}</TABLE>`;
}

export function diagramToDot(diagram: Diagram): string {
  if (diagram.nodes.length === 0) throw new Error('Cannot render an empty diagram.');
  const nodes = new Set(diagram.nodes.map(n => n.id));
  for (const edge of diagram.edges) {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) throw new Error(`Unresolved diagram edge: ${edge.id}.`);
  }
  const lines = [
    'digraph ontology {',
    'graph [rankdir=BT, bgcolor="transparent", pad=0.4, nodesep=0.55, ranksep=1.0, splines=polyline, outputorder=edgesfirst];',
    'node [shape=plain, fontname="Arial", fontsize=12, color="#334155"];',
    'edge [fontname="Arial", fontsize=10, color="#64748b", fontcolor="#334155", arrowsize=0.85];',
  ];
  for (const node of diagram.nodes) {
    const fill = node.external ? '#f1f5f9' : node.stereotype === 'type' ? '#f4efff' : '#f5faff';
    lines.push(`${quote(node.id)} [id=${quote(node.id)}, label=<${nodeLabel(node)}>, style="filled", fillcolor=${quote(fill)}, tooltip=${quote(node.iri)}];`);
  }
  for (const edge of diagram.edges) {
    const attributes = [`id=${quote(edge.id)}`, `tooltip=${quote(edge.iri)}`];
    if (edge.kind === 'generalization') {
      attributes.push('arrowhead="empty"', 'weight=3');
    } else if (edge.kind === 'categorization') {
      attributes.push('style="dashed"', 'arrowhead="vee"', `label=${quote('categorizes')}`, 'weight=0.5');
    } else {
      const source = edge.sourceCardinality.value + (edge.sourceCardinality.declared ? '' : ' (default)');
      const target = edge.targetCardinality.value + (edge.targetCardinality.declared ? '' : ' (default)');
      attributes.push('dir="none"', 'weight=0.5',
        `label=${quote([edge.stereotype ? stereo(edge.stereotype) : '', edge.name].filter(Boolean).join('\n'))}`,
        `taillabel=${quote(source)}`, `headlabel=${quote(target)}`, 'labeldistance=2.2');
      if (edge.stereotype === 'componentOf' || edge.stereotype === 'memberOf') {
        attributes.push('dir="forward"', 'arrowhead="odiamond"');
      }
    }
    lines.push(`${quote(edge.source)} -> ${quote(edge.target)} [${attributes.join(', ')}];`);
  }
  for (const set of diagram.gensets) {
    const flags = [set.disjoint ? 'disjoint' : 'overlapping', set.complete ? 'complete' : 'incomplete'];
    lines.push(`${quote(set.id)} [id=${quote(set.id)}, shape=note, style="filled", fillcolor="#fff8e8", label=${quote(`${set.name}\n{${flags.join(', ')}}`)}, tooltip=${quote(set.iri)}];`);
    for (const target of [set.general, ...set.specifics, ...set.categorizers]) {
      lines.push(`${quote(set.id)} -> ${quote(target)} [style="dotted", dir="none", constraint=false, color="#b0893f"];`);
    }
  }
  lines.push('}');
  return lines.join('\n');
}

let renderer: ReturnType<typeof instance> | undefined;

/** Render a Graphviz document to an SVG fragment starting at the root `<svg>`. */
export async function renderDot(dot: string): Promise<string> {
  renderer ??= instance();
  const viz = await renderer;
  const svg = viz.renderString(dot, { format: 'svg', engine: 'dot' });
  const start = svg.indexOf('<svg');
  if (start < 0) throw new Error('Renderer did not return an SVG document.');
  return svg.slice(start);
}

export async function renderSvg(diagram: Diagram): Promise<string> {
  return renderDot(diagramToDot(diagram));
}
