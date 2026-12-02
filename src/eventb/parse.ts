import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type {
  Development,
  EventBComponent,
  EventBContext,
  EventBEvent,
  EventBMachine,
  LabeledFormula,
} from './types.js';

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CONVERGENCE = new Set(['ordinary', 'convergent', 'anticipated']);
const NAME_SECTIONS = new Set(['refines', 'sees', 'extends', 'variables', 'sets', 'constants', 'any']);
const FORMULA_SECTIONS = new Set(['invariants', 'axioms', 'where', 'with', 'then']);

interface Line {
  number: number;
  text: string;
}

function fail(file: string, line: number, message: string): never {
  throw new Error(`${file}:${line}: ${message}`);
}

function stripComments(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new Error('Unclosed block comment.');
      out += text.slice(i, end + 2).replace(/[^\n]/g, ' ');
      i = end + 1;
      continue;
    }
    if (text.startsWith('//', i)) {
      let end = text.indexOf('\n', i);
      if (end < 0) end = text.length;
      out += ' '.repeat(end - i);
      i = end - 1;
      continue;
    }
    out += text[i];
  }
  return out;
}

function linesOf(text: string, file: string): Line[] {
  let source = text;
  if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
  try {
    source = stripComments(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${file}: ${message}`);
  }
  return source.split(/\r?\n/).map((text, index) => ({ number: index + 1, text: text.trim() })).filter(line => line.text.length > 0);
}

function firstWord(text: string): string {
  return text.split(/\s+/, 1)[0] ?? '';
}

function identifier(name: string, file: string, line: number): string {
  if (!IDENTIFIER.test(name)) fail(file, line, `expected an identifier, found ${JSON.stringify(name)}.`);
  return name;
}

function namesFrom(text: string, file: string, line: number): string[] {
  return text.split(/[\s,]+/).filter(Boolean).map(name => identifier(name, file, line));
}

function isStop(text: string): boolean {
  const word = firstWord(text);
  return word === 'end' || word === 'event' || CONVERGENCE.has(word)
    || NAME_SECTIONS.has(word) || FORMULA_SECTIONS.has(word)
    || word === 'events' || word === 'variant' || word === 'machine' || word === 'context';
}

function readNames(lines: Line[], index: number, file: string): { names: string[]; index: number } {
  const names: string[] = [];
  while (index < lines.length && !isStop(lines[index].text)) {
    names.push(...namesFrom(lines[index].text, file, lines[index].number));
    index++;
  }
  return { names, index };
}

function readNameSection(lines: Line[], index: number, keyword: string, file: string): { names: string[]; index: number } {
  const line = lines[index];
  const rest = line.text.slice(keyword.length).trim();
  if (rest) return { names: namesFrom(rest, file, line.number), index: index + 1 };
  return readNames(lines, index + 1, file);
}

function readFormulas(lines: Line[], index: number, file: string): { formulas: LabeledFormula[]; index: number } {
  const formulas: LabeledFormula[] = [];
  while (index < lines.length && !isStop(lines[index].text)) {
    const line = lines[index];
    const theorem = /^theorem\s+@(\S+)\s*(.*)$/.exec(line.text);
    const plain = /^@(\S+)\s*(.*)$/.exec(line.text);
    const match = theorem ?? plain;
    if (!match) fail(file, line.number, `expected a labeled formula, found ${JSON.stringify(line.text)}.`);
    let formula = match[2];
    index++;
    while (index < lines.length && !isStop(lines[index].text) && !lines[index].text.startsWith('@') && !lines[index].text.startsWith('theorem')) {
      formula += ` ${lines[index].text}`;
      index++;
    }
    if (!formula.trim()) fail(file, line.number, `formula @${match[1]} is empty.`);
    formulas.push({ label: match[1], formula: formula.trim(), theorem: Boolean(theorem) });
  }
  return { formulas, index };
}

function readVariant(lines: Line[], index: number): { variant: string; index: number } {
  const parts: string[] = [];
  const rest = lines[index].text.slice('variant'.length).trim();
  if (rest) parts.push(rest);
  index++;
  while (index < lines.length && !isStop(lines[index].text)) {
    parts.push(lines[index].text);
    index++;
  }
  return { variant: parts.join(' ').trim(), index };
}

function parseEvent(lines: Line[], index: number, file: string): { event: EventBEvent; index: number } {
  const line = lines[index];
  let text = line.text;
  let convergence: EventBEvent['convergence'];
  const prefix = firstWord(text);
  if (CONVERGENCE.has(prefix)) {
    convergence = prefix as EventBEvent['convergence'];
    text = text.slice(prefix.length).trim();
  }
  const match = /^event\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(text);
  if (!match) fail(file, line.number, `expected an event, found ${JSON.stringify(line.text)}.`);
  const event: EventBEvent = {
    name: match[1],
    refines: [],
    parameters: [],
    guards: [],
    witnesses: [],
    actions: [],
  };
  if (convergence) event.convergence = convergence;
  index++;
  while (index < lines.length) {
    const current = lines[index];
    const word = firstWord(current.text);
    if (word === 'end') return { event, index: index + 1 };
    if (word === 'refines') {
      const read = readNameSection(lines, index, 'refines', file);
      event.refines.push(...read.names);
      index = read.index;
      continue;
    }
    if (word === 'any') {
      const read = readNameSection(lines, index, 'any', file);
      if (read.names.length === 0) fail(file, current.number, 'any needs at least one parameter.');
      event.parameters.push(...read.names);
      index = read.index;
      continue;
    }
    if (word === 'where' || word === 'with' || word === 'then') {
      const read = readFormulas(lines, index + 1, file);
      const target = word === 'where' ? event.guards : word === 'with' ? event.witnesses : event.actions;
      target.push(...read.formulas);
      index = read.index;
      continue;
    }
    fail(file, current.number, `unexpected event clause ${JSON.stringify(current.text)}.`);
  }
  fail(file, line.number, `event ${event.name} is missing end.`);
}

function emptyMachine(name: string, file: string): EventBMachine {
  return {
    kind: 'machine', name, file, refines: [], sees: [], variables: [], invariants: [], events: [],
  };
}

function emptyContext(name: string, file: string): EventBContext {
  return { kind: 'context', name, file, extends: [], sets: [], constants: [], axioms: [] };
}

/** Parse one Camille component. A file holds one machine or one context. */
export function parseEventB(text: string, file = 'model.camille'): EventBComponent {
  const lines = linesOf(text, file);
  if (lines.length === 0) throw new Error(`${file}: empty Event-B file.`);
  const head = /^(machine|context)\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(lines[0].text);
  if (!head) fail(file, lines[0].number, 'expected a machine or a context.');
  const kind = head[1];
  const name = head[2];
  const machine = kind === 'machine' ? emptyMachine(name, file) : undefined;
  const context = kind === 'context' ? emptyContext(name, file) : undefined;
  let index = 1;
  let closed = false;
  while (index < lines.length) {
    const line = lines[index];
    const word = firstWord(line.text);
    if (word === 'end') {
      closed = true;
      index++;
      break;
    }
    if (word === 'refines' || word === 'sees' || word === 'extends' || word === 'variables' || word === 'sets' || word === 'constants') {
      if (word === 'refines' && !machine) fail(file, line.number, 'a context does not refine.');
      if (word === 'sees' && !machine) fail(file, line.number, 'a context does not see a context; use extends.');
      if (word === 'extends' && !context) fail(file, line.number, 'a machine does not extend a context; use sees.');
      if ((word === 'variables') && !machine) fail(file, line.number, 'a context has no variables.');
      if ((word === 'sets' || word === 'constants') && !context) fail(file, line.number, `a machine has no ${word}; those belong in a context.`);
      const read = readNameSection(lines, index, word, file);
      if (machine && word === 'refines') machine.refines.push(...read.names);
      if (machine && word === 'sees') machine.sees.push(...read.names);
      if (machine && word === 'variables') machine.variables.push(...read.names);
      if (context && word === 'extends') context.extends.push(...read.names);
      if (context && word === 'sets') context.sets.push(...read.names);
      if (context && word === 'constants') context.constants.push(...read.names);
      index = read.index;
      continue;
    }
    if (word === 'invariants' || word === 'axioms') {
      if (word === 'invariants' && !machine) fail(file, line.number, 'a context has axioms, not invariants.');
      if (word === 'axioms' && !context) fail(file, line.number, 'a machine has invariants, not axioms.');
      const read = readFormulas(lines, index + 1, file);
      if (machine) machine.invariants.push(...read.formulas);
      if (context) context.axioms.push(...read.formulas);
      index = read.index;
      continue;
    }
    if (word === 'variant') {
      if (!machine) fail(file, line.number, 'a context has no variant.');
      const read = readVariant(lines, index);
      machine.variant = read.variant;
      index = read.index;
      continue;
    }
    if (word === 'events') {
      if (!machine) fail(file, line.number, 'a context has no events.');
      index++;
      while (index < lines.length && firstWord(lines[index].text) !== 'end') {
        const parsed = parseEvent(lines, index, file);
        machine.events.push(parsed.event);
        index = parsed.index;
      }
      continue;
    }
    fail(file, line.number, `unexpected clause ${JSON.stringify(line.text)}.`);
  }
  if (!closed) fail(file, lines[0].number, `${kind} ${name} is missing end.`);
  if (index < lines.length) fail(file, lines[index].number, 'one file contains one machine or one context.');
  return (machine ?? context)!;
}

/** Collect `.camille` files. A directory contributes the files in that directory, in name order. */
export function eventBPaths(inputs: string[]): string[] {
  const files: string[] = [];
  for (const input of inputs) {
    const path = resolve(input);
    let info;
    try {
      info = statSync(path);
    } catch {
      throw new Error(`Event-B input not found: ${path}`);
    }
    if (info.isDirectory()) {
      const found = readdirSync(path).filter(name => name.endsWith('.camille')).sort().map(name => join(path, name));
      if (found.length === 0) throw new Error(`No .camille files in ${path}.`);
      files.push(...found);
    } else {
      files.push(path);
    }
  }
  if (files.length === 0) throw new Error('No Event-B files provided.');
  return files;
}

/** Load a development from Camille files or directories. */
export function loadEventB(inputs: string[]): Development {
  const contexts: EventBContext[] = [];
  const machines: EventBMachine[] = [];
  const seen = new Set<string>();
  for (const file of eventBPaths(inputs)) {
    const component = parseEventB(readFileSync(file, 'utf8'), file);
    if (seen.has(component.name)) throw new Error(`Duplicate Event-B component ${component.name}.`);
    seen.add(component.name);
    if (component.kind === 'context') contexts.push(component);
    else machines.push(component);
  }
  if (machines.length === 0) throw new Error('The development has no machine to simulate.');
  return { contexts, machines };
}

/** The machines no other loaded machine refines. The viewer opens the last of these. */
export function leafMachines(development: Development): EventBMachine[] {
  const refined = new Set(development.machines.flatMap(machine => machine.refines));
  const leaves = development.machines.filter(machine => !refined.has(machine.name));
  return leaves.length > 0 ? leaves : development.machines;
}
