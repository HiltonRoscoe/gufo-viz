// OntoUML JSON shape, matched to the format tonto-cli `generate` emits and
// `import`/`importSingle` consume (captured empirically; note `type: "Relation"`
// rather than the public ontouml-schema's "BinaryRelation").

export type ClassStereotype =
  | 'kind'
  | 'subkind'
  | 'phase'
  | 'role'
  | 'category'
  | 'phaseMixin'
  | 'roleMixin'
  | 'mixin'
  | 'collective'
  | 'quantity'
  | 'quality'
  | 'mode'
  | 'relator'
  | 'event'
  | 'situation'
  | 'datatype'
  | 'enumeration'
  | 'type'
  | 'abstract';

export type RelationStereotype =
  | 'mediation'
  | 'characterization'
  | 'componentOf'
  | 'memberOf'
  | 'participation'
  | 'historicalDependence'
  | 'externalDependence'
  | 'material';

export type AggregationKind = 'COMPOSITE' | 'SHARED' | 'NONE';

export type RestrictedTo =
  | 'abstract'
  | 'collective'
  | 'event'
  | 'extrinsic-mode'
  | 'functional-complex'
  | 'intrinsic-mode'
  | 'quality'
  | 'quantity'
  | 'relator'
  | 'situation'
  | 'type';

export interface Ref {
  type: 'Class' | 'Generalization';
  id: string;
}

export interface LiteralJSON {
  propertyAssignments: Record<string, unknown>;
  type: 'Literal';
  id: string;
  name: string | null;
  description: string | null;
}

export interface PropertyJSON {
  stereotype: string | null;
  cardinality: string;
  propertyType: Ref | null;
  subsettedProperties: Ref[] | null;
  redefinedProperties: Ref[] | null;
  aggregationKind: AggregationKind | null;
  isDerived: boolean;
  isOrdered: boolean;
  isReadOnly: boolean;
  propertyAssignments: Record<string, unknown>;
  type: 'Property';
  id: string;
  name: string | null;
  description: string | null;
}

export interface ClassJSON {
  stereotype: ClassStereotype | null;
  restrictedTo: RestrictedTo[];
  properties: PropertyJSON[] | null;
  literals: LiteralJSON[] | null;
  isAbstract: boolean;
  isDerived: boolean;
  isExtensional: boolean;
  isPowertype: boolean;
  order: string | null;
  propertyAssignments: Record<string, unknown>;
  type: 'Class';
  id: string;
  name: string | null;
  description: string | null;
}

export interface RelationJSON {
  stereotype: RelationStereotype | null;
  properties: PropertyJSON[];
  isAbstract: boolean;
  isDerived: boolean;
  propertyAssignments: Record<string, unknown>;
  type: 'Relation';
  id: string;
  name: string | null;
  description: string | null;
}

export interface GeneralizationJSON {
  general: Ref;
  specific: Ref;
  propertyAssignments: Record<string, unknown>;
  type: 'Generalization';
  id: string;
  name: string | null;
  description: string | null;
}

export interface GeneralizationSetJSON {
  isDisjoint: boolean;
  isComplete: boolean;
  categorizer: Ref | null;
  generalizations: Ref[];
  propertyAssignments: Record<string, unknown>;
  type: 'GeneralizationSet';
  id: string;
  name: string | null;
  description: string | null;
}

export type PackageContent =
  | ClassJSON
  | RelationJSON
  | GeneralizationJSON
  | GeneralizationSetJSON
  | PackageJSON;

export interface PackageJSON {
  contents: PackageContent[];
  propertyAssignments: Record<string, unknown>;
  type: 'Package';
  id: string;
  name: string | null;
  description: string | null;
}

export interface ProjectJSON {
  model: PackageJSON;
  diagrams: null;
  type: 'Project';
  id: string;
  name: string | null;
  description: string | null;
}
