import type { Development, EventBContext, EventBEvent, EventBMachine } from './types.js';

const REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  [':∈', '::'],
  ['⇔', ' <=> '],
  ['⇒', ' => '],
  ['≠', '/='],
  ['≤', '<='],
  ['≥', '>='],
  ['≔', ':='],
  ['∉', '/:'],
  ['∈', ':'],
  ['⊆', '<:'],
  ['⊂', '<<:'],
  ['∧', ' & '],
  ['∨', ' or '],
  ['¬', ' not '],
  ['↦', '|->'],
  ['∅', '{}'],
  ['ℕ1', 'NATURAL1'],
  ['ℕ', 'NATURAL'],
  ['ℤ', 'INTEGER'],
  ['·', '.'],
];

export interface ClassicalMachine {
  /** Classical B source ProB can animate. */
  source: string;
  /** Carrier sets that the axioms do not enumerate. ProB needs a finite scope for each. */
  deferred: string[];
}

function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const char of text) {
    if (char === '{' || char === '(') depth++;
    if ((char === '}' || char === ')') && depth > 0) depth--;
    if (char === ',' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function replaceOperators(formula: string): string {
  let text = formula;
  for (const [from, to] of REPLACEMENTS) text = text.replaceAll(from, to);
  return text.replace(/[ \t]{2,}/g, ' ').trim();
}

function assertSupported(translated: string, original: string): void {
  const bad = /[^\sA-Za-z0-9_(){}\[\].,:;=<>|&/+*-]/.exec(translated);
  if (bad) {
    throw new Error(`Unsupported Event-B formula ${JSON.stringify(original)} (character ${JSON.stringify(bad[0])} is outside the simulated subset).`);
  }
}

function expandPartition(formula: string): string | undefined {
  if (!/^partition\s*\(/.test(formula)) return undefined;
  const match = /^partition\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*,([\s\S]*)\)\s*$/.exec(formula);
  if (!match) throw new Error(`Unsupported partition axiom ${JSON.stringify(formula)}.`);
  const elements: string[] = [];
  for (const part of splitTop(match[2])) {
    const element = /^\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}$/.exec(part.trim());
    if (!element) throw new Error(`Unsupported partition axiom ${JSON.stringify(formula)}. Each member must be a singleton.`);
    elements.push(element[1]);
  }
  if (elements.length === 0) throw new Error(`Unsupported partition axiom ${JSON.stringify(formula)}.`);
  const distinct: string[] = [];
  for (let i = 0; i < elements.length; i++) {
    for (let j = i + 1; j < elements.length; j++) distinct.push(`${elements[i]} /= ${elements[j]}`);
  }
  return [`${match[1]} = {${elements.join(', ')}}`, ...distinct].join(' & ');
}

function translatePredicate(formula: string): string {
  const expanded = expandPartition(formula.trim());
  const translated = expanded ?? replaceOperators(formula);
  assertSupported(translated, formula);
  return translated;
}

function translateAction(formula: string): string {
  const translated = replaceOperators(formula.trim());
  assertSupported(translated, formula);
  const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*(::|:=)\s*(\S(?:.*\S)?)$/.exec(translated);
  if (!match) throw new Error(`Unsupported Event-B action ${JSON.stringify(formula)}. Simulation accepts ≔ and :∈ assignments.`);
  return `${match[1]}${match[2]}${match[3]}`;
}

function contextClosure(machine: EventBMachine, development: Development): EventBContext[] {
  const byName = new Map(development.contexts.map(context => [context.name, context]));
  const ordered: EventBContext[] = [];
  const seen = new Set<string>();
  const visit = (name: string, stack: string[]): void => {
    if (seen.has(name)) return;
    if (stack.includes(name)) throw new Error(`Context cycle: ${[...stack, name].join(' -> ')}.`);
    const context = byName.get(name);
    if (!context) throw new Error(`Machine ${machine.name} sees ${name}, and that context is not loaded.`);
    for (const extended of context.extends) visit(extended, [...stack, name]);
    seen.add(name);
    ordered.push(context);
  };
  for (const name of machine.sees) visit(name, []);
  return ordered;
}

function unique(names: string[], kind: string): string[] {
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) throw new Error(`Duplicate ${kind} ${name}.`);
    seen.add(name);
  }
  return names;
}

function operation(event: EventBEvent): string {
  const parameters = event.parameters.length ? `(${event.parameters.join(',')})` : '';
  const guard = event.guards.map(guard => `(${translatePredicate(guard.formula)})`).join(' & ') || '(1=1)';
  const body = event.actions.map(action => translateAction(action.formula)).join(' || ') || 'skip';
  return `${event.name}${parameters} = PRE ${guard} THEN ${body} END`;
}

/**
 * Translate one machine and the contexts it sees into a classical B machine.
 * ProB's command line animates that image. Refinement clauses stay in the
 * Camille view; the concrete events are animated as written.
 */
export function translateMachine(machine: EventBMachine, development: Development): ClassicalMachine {
  const contexts = contextClosure(machine, development);
  const sets = unique(contexts.flatMap(context => context.sets), 'carrier set');
  const constants = unique(contexts.flatMap(context => context.constants), 'constant');
  const properties = contexts.flatMap(context => context.axioms.map(axiom => translatePredicate(axiom.formula)));
  const enumerated = (set: string) => properties.some(property => new RegExp(`(?:^|\\s)${set}\\s*=\\s*\\{`).test(property));
  const deferred = sets.filter(set => !enumerated(set));
  const initialisations = machine.events.filter(event => event.name === 'INITIALISATION');
  if (initialisations.length !== 1) throw new Error(`Machine ${machine.name} needs one INITIALISATION event.`);
  const initialisation = initialisations[0];
  if (initialisation.parameters.length || initialisation.guards.length) {
    throw new Error(`INITIALISATION of ${machine.name} cannot take parameters or guards.`);
  }
  const invariant = machine.invariants.map(item => `(${translatePredicate(item.formula)})`).join(' &\n  ') || '1=1';
  const init = initialisation.actions.map(action => translateAction(action.formula)).join(' || ') || 'skip';
  const operations = machine.events.filter(event => event.name !== 'INITIALISATION').map(operation);
  const lines = [`MACHINE ${machine.name}`];
  if (sets.length) lines.push('SETS', `  ${sets.join('; ')}`);
  if (constants.length) lines.push('CONSTANTS', `  ${constants.join(', ')}`);
  if (properties.length) lines.push('PROPERTIES', `  ${properties.map(property => `(${property})`).join(' &\n  ')}`);
  if (machine.variables.length) lines.push('VARIABLES', `  ${machine.variables.join(', ')}`);
  lines.push('INVARIANT', `  ${invariant}`, 'INITIALISATION', `  ${init}`);
  if (operations.length) {
    lines.push('OPERATIONS');
    operations.forEach((text, index) => lines.push(`  ${text}${index === operations.length - 1 ? '' : ';'}`));
  }
  lines.push('END', '');
  return { source: lines.join('\n'), deferred };
}
