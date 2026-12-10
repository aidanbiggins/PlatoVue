export type OrgNodeKind = 'person' | 'vacancy' | 'unknown';
export type OrgScopeDepth = 'own' | 'direct' | 'all';

export interface OrgStructureNode {
  id: string;
  parentId: string | null;
  name: string;
  title: string | null;
  location: string | null;
  employeeId: string | null;
  email: string | null;
  kind: OrgNodeKind;
}

export interface OrgStructurePayload {
  schemaVersion: 1 | 2;
  asOf: string;
  sourceName: string;
  nodes: OrgStructureNode[];
  matches: Record<string, string | string[]>;
}

export interface OrgStructureVersion {
  revision: number;
  published_at: string;
  published_by: string;
  payload: OrgStructurePayload;
}

export type OrgColumnKey = 'id' | 'parentId' | 'name' | 'title' | 'location' | 'employeeId' | 'email';
export type OrgColumnMapping = Record<OrgColumnKey, string>;

export interface OrgImportReview {
  nodes: OrgStructureNode[];
  errors: string[];
  warnings: string[];
  rootIds: string[];
}
