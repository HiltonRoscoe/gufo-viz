import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import type { ClassicalMachine } from './classical.js';
import type { SimulationState, SimulationTransition } from './types.js';

export interface Probcli {
  command: string;
  version: string;
}

export interface ExploredMachine {
  states: SimulationState[];
  transitions: Array<Omit<SimulationTransition, 'target'>>;
  initial: string;
}

/** Directories a ProB build needs on PATH, plus a Windows working directory.
 *
 * The Windows zip keeps libgcc and the ProB DLLs in `lib/` beside
 * `probcli.exe`. The loader does not search that subdirectory, so `lib` is
 * put on PATH. On Windows the working directory is the install folder, where
 * `stdlib` and `tcl` sit beside the executable. Linux finds its shared
 * objects from the executable itself.
 */
export function probLaunchOptions(command: string): { cwd?: string; env: NodeJS.ProcessEnv } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const directory = dirname(command);
  if (directory !== '.' && directory !== '') {
    const lib = join(directory, 'lib');
    const prefix = existsSync(lib) ? [directory, lib] : [directory];
    const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
    env[pathKey] = [...prefix, env[pathKey] ?? ''].filter(part => part.length > 0).join(delimiter);
    if (process.platform === 'win32') return { cwd: directory, env };
  }
  return { env };
}

/** Run `probcli -version` and return the command that worked. */
export function probeProbcli(explicit?: string): Probcli {
  const command = explicit || process.env.PROBCLI || 'probcli';
  const result = spawnSync(command, ['-version'], { encoding: 'utf8', timeout: 30_000, ...probLaunchOptions(command) });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? output.trim();
    throw new Error(
      `ProB's probcli is required for simulation and did not run (${command}). `
      + `Install ProB 1.16.1 and set PROBCLI to the executable. ${detail}`,
    );
  }
  const version = output.split(/\r?\n/).map(line => line.trim()).find(line => line.includes('VERSION')) ?? 'ProB';
  return { command, version };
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

function unescapeDot(value: string): string {
  return value.replace(/\\(.)/g, (_match, char: string) => char === 'n' ? '\n' : char);
}

function quotedAttribute(attributes: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*"((?:\\\\.|[^"\\\\])*)"`).exec(attributes);
  return match ? unescapeDot(match[1]) : undefined;
}

function valuesOf(label: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const part of splitTop(label)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]*?)\s*$/.exec(part);
    if (!match) throw new Error(`ProB state ${JSON.stringify(label)} has an unreadable part ${JSON.stringify(part)}.`);
    values[match[1]] = match[2];
  }
  if (Object.keys(values).length === 0) throw new Error(`ProB state ${JSON.stringify(label)} names no variables.`);
  return values;
}

function internalEdge(label: string): boolean {
  return label === 'SETUP_CONSTANTS' || label === 'INITIALISATION'
    || label.startsWith('SETUP_CONSTANTS(') || label.startsWith('INITIALISATION(');
}

function eventName(label: string): string {
  return /^([A-Za-z_][A-Za-z0-9_]*)/.exec(label)?.[1] ?? label;
}

function byId(left: string, right: string): number {
  const a = Number(left);
  const b = Number(right);
  if (Number.isInteger(a) && Number.isInteger(b)) return a - b;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Read the state space ProB writes with `-dot state_space`. */
export function parseProbDot(dot: string): ExploredMachine {
  const nodes = new Map<string, string | undefined>();
  const edges: Array<{ from: string; to: string; label: string }> = [];
  const nodePattern = /^\s*("?)([A-Za-z0-9_]+)\1\s*\[(.*)\]\s*;\s*$/;
  const edgePattern = /^\s*("?)([A-Za-z0-9_]+)\1\s*->\s*("?)([A-Za-z0-9_]+)\3\s*\[(.*)\]\s*;\s*$/;
  for (const line of dot.split(/\r?\n/)) {
    const edge = edgePattern.exec(line);
    if (edge) {
      const label = quotedAttribute(edge[5], 'label');
      if (label !== undefined) edges.push({ from: edge[2], to: edge[4], label });
      continue;
    }
    const node = nodePattern.exec(line);
    if (node) nodes.set(node[2], quotedAttribute(node[3], 'label'));
  }
  if (nodes.size === 0) throw new Error('ProB did not write a state space.');
  const states = new Map<string, SimulationState>();
  const remember = (id: string): SimulationState | undefined => {
    if (id === 'root' || states.has(id)) return states.get(id);
    const label = nodes.get(id);
    if (!label || !label.includes('=')) return undefined;
    const state = { id, values: valuesOf(label) };
    states.set(id, state);
    return state;
  };
  const initials = edges.filter(edge => edge.label === 'INITIALISATION' || edge.label.startsWith('INITIALISATION('));
  for (const edge of initials) remember(edge.to);
  const transitions: ExploredMachine['transitions'] = [];
  for (const edge of edges) {
    if (internalEdge(edge.label)) continue;
    const from = remember(edge.from);
    const to = remember(edge.to);
    if (!from || !to) throw new Error(`ProB transition ${edge.label} is not between variable states.`);
    transitions.push({ from: from.id, to: to.id, event: eventName(edge.label), label: edge.label });
  }
  const initialIds = [...new Set(initials.map(edge => edge.to))].filter(id => states.has(id)).sort(byId);
  if (initialIds.length !== 1) {
    throw new Error(`ProB returned ${initialIds.length} initial states; expected one INITIALISATION.`);
  }
  transitions.sort((left, right) => byId(left.from, right.from) || byId(left.to, right.to) || (left.label < right.label ? -1 : left.label > right.label ? 1 : 0));
  return {
    states: [...states.values()].sort((left, right) => byId(left.id, right.id)),
    transitions,
    initial: initialIds[0],
  };
}

export interface ExploreOptions {
  command: string;
  carrierSize: number;
  maxStates: number;
}

/** Model-check a classical B machine and return the explored state space. */
export function exploreMachine(machine: ClassicalMachine, options: ExploreOptions): ExploredMachine {
  const dir = mkdtempSync(join(tmpdir(), 'gufo-viz-prob-'));
  try {
    const file = join(dir, 'machine.mch');
    const dot = join(dir, 'space.dot');
    writeFileSync(file, machine.source, 'utf8');
    const args = [
      file, '-mc', String(options.maxStates), '-bf', '-nodead', '-strict',
      '-p', 'RANDOMISE_OPERATION_ORDER', 'FALSE',
    ];
    for (const set of machine.deferred) args.push('-card', set, String(options.carrierSize));
    args.push('-dot', 'state_space', dot);
    const result = spawnSync(options.command, args, {
      encoding: 'utf8', timeout: 120_000, maxBuffer: 20_000_000, ...probLaunchOptions(options.command),
    });
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
    if (result.error) throw new Error(`Could not run ProB (${options.command}): ${result.error.message}`);
    if (result.status !== 0) throw new Error(`ProB rejected the model.\n${output}\n\n${machine.source}`);
    if (/Not all states examined/i.test(output)) {
      throw new Error(`ProB stopped at the state limit of ${options.maxStates}. Raise --max-states or lower --carrier-size.\n${output}`);
    }
    return parseProbDot(readFileSync(dot, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
