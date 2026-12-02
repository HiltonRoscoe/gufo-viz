/** One labeled predicate or action, as written in the Camille source. */
export interface LabeledFormula {
  label: string;
  formula: string;
  theorem: boolean;
}

export interface EventBEvent {
  name: string;
  convergence?: 'ordinary' | 'convergent' | 'anticipated';
  refines: string[];
  parameters: string[];
  guards: LabeledFormula[];
  witnesses: LabeledFormula[];
  actions: LabeledFormula[];
}

interface ComponentBase {
  name: string;
  file: string;
}

export interface EventBContext extends ComponentBase {
  kind: 'context';
  extends: string[];
  sets: string[];
  constants: string[];
  axioms: LabeledFormula[];
}

export interface EventBMachine extends ComponentBase {
  kind: 'machine';
  refines: string[];
  sees: string[];
  variables: string[];
  invariants: LabeledFormula[];
  variant?: string;
  events: EventBEvent[];
}

export type EventBComponent = EventBContext | EventBMachine;

export interface Development {
  contexts: EventBContext[];
  machines: EventBMachine[];
}

export interface SimulationState {
  id: string;
  values: Record<string, string>;
}

export interface SimulationTransition {
  from: string;
  to: string;
  event: string;
  /** ProB's operation label, including the parameter values it chose. */
  label: string;
  target: Record<string, string>;
}

/** One machine's state space, as explored by ProB. */
export interface Simulation {
  machine: string;
  states: SimulationState[];
  transitions: SimulationTransition[];
  initial: string;
}

export interface SimulationRun {
  simulator: 'prob';
  probVersion: string;
  carrierSize: number;
  maxStates: number;
  development: Development;
  simulations: Simulation[];
}
