import { translateMachine } from './classical.js';
import { exploreMachine, probeProbcli } from './prob.js';
import type { Development, Simulation, SimulationRun } from './types.js';

export interface SimulateOptions {
  /** probcli executable. Defaults to PROBCLI, then `probcli` on PATH. */
  probcli?: string;
  /** Elements ProB gives each bare carrier set. */
  carrierSize?: number;
  /** Maximum states ProB may explore in one machine. */
  maxStates?: number;
}

function bounds(options: SimulateOptions): { carrierSize: number; maxStates: number } {
  const carrierSize = options.carrierSize ?? 1;
  const maxStates = options.maxStates ?? 500;
  if (!Number.isInteger(carrierSize) || carrierSize < 1 || carrierSize > 20) {
    throw new Error('Carrier size must be an integer from 1 to 20.');
  }
  if (!Number.isInteger(maxStates) || maxStates < 1 || maxStates > 100_000) {
    throw new Error('State limit must be an integer from 1 to 100000.');
  }
  return { carrierSize, maxStates };
}

/** Explore every machine with ProB. Each step in the result is a ProB transition. */
export function simulateDevelopment(development: Development, options: SimulateOptions = {}): SimulationRun {
  const { carrierSize, maxStates } = bounds(options);
  const prob = probeProbcli(options.probcli);
  const simulations: Simulation[] = development.machines.map(machine => {
    const classical = translateMachine(machine, development);
    const explored = exploreMachine(classical, { command: prob.command, carrierSize, maxStates });
    const byId = new Map(explored.states.map(state => [state.id, state]));
    return {
      machine: machine.name,
      states: explored.states,
      initial: explored.initial,
      transitions: explored.transitions.map(transition => ({
        ...transition,
        target: byId.get(transition.to)?.values ?? {},
      })),
    };
  });
  return {
    simulator: 'prob',
    probVersion: prob.version,
    carrierSize,
    maxStates,
    development,
    simulations,
  };
}
