import type { OrgColumnKey, OrgColumnMapping, OrgImportReview, OrgScopeDepth, OrgStructureNode, OrgStructurePayload } from '../types/orgStructure';

export const ORG_STRUCTURE_LIMIT = 25000;
export const ORG_STRUCTURE_MAX_DEPTH = 100;
export const ORG_COLUMN_LABELS: Record<OrgColumnKey, string> = {
  id: 'Chart node ID', parentId: 'Reports to node ID', name: 'Name', title: 'Job title',
  location: 'Location', employeeId: 'Employee ID', email: 'Work email',
};

export function orgMatchIds(value: string | string[] | undefined): string[] {
  return Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : [];
}

const aliases: Record<OrgColumnKey, string[]> = {
  id: ['unique identifier', 'node id', 'employee id', 'worker id'],
  parentId: ['reports to', 'manager employee id', 'manager id', 'parent id'],
  name: ['name', 'employee name', 'worker name'],
  title: ['line detail 1', 'job title', 'title'],
  location: ['line detail 2', 'location'],
  employeeId: ['employee id', 'worker id'],
  email: ['work email', 'email', 'email address'],
};

export function suggestOrgColumns(headers: string[]): OrgColumnMapping {
  return Object.fromEntries(Object.entries(aliases).map(([key, names]) => [key,
    headers.find(header => names.includes(header.trim().toLowerCase())) || '',
  ])) as OrgColumnMapping;
}

function clean(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
}

export function reviewOrgRows(rows: Record<string, unknown>[], mapping: OrgColumnMapping): OrgImportReview {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!mapping.id || !mapping.name || !mapping.parentId) errors.push('Map node ID, name and reports-to columns.');
  if (rows.length === 0 || rows.length > ORG_STRUCTURE_LIMIT) errors.push(`Choose a file with 1–${ORG_STRUCTURE_LIMIT.toLocaleString()} entries.`);
  const nodes: OrgStructureNode[] = rows.slice(0, ORG_STRUCTURE_LIMIT).map((row, index) => {
    const get = (key: OrgColumnKey) => clean(row[mapping[key]]);
    const name = get('name');
    const id = get('id');
    if (!id || !name) errors.push(`Row ${index + 2}: node ID and name are required.`);
    if ([id, name, get('parentId'), get('title'), get('location'), get('employeeId'), get('email')].some(value => value.length > 300)) {
      errors.push(`Row ${index + 2}: a mapped value exceeds 300 characters.`);
    }
    const truncated = /\.\.\.$|…$/.test(name);
    const vacancy = /\(unfilled\)|\(position fill:/i.test(name);
    return {
      id, name, parentId: get('parentId') || null, title: get('title') || null,
      location: get('location') || null, employeeId: get('employeeId') || null,
      email: get('email') || null, kind: vacancy ? 'vacancy' : truncated ? 'unknown' : 'person',
    };
  });
  const byId = new Map<string, OrgStructureNode>();
  for (const [index, node] of nodes.entries()) {
    if (byId.has(node.id)) errors.push(`Duplicate node ID at entry ${index + 1}.`);
    byId.set(node.id, node);
  }
  for (const [index, node] of nodes.entries()) {
    if (node.parentId && !byId.has(node.parentId)) errors.push(`A reports-to reference is missing from this file (entry ${index + 1}).`);
  }
  const resolved = new Set<string>();
  for (const node of nodes) {
    const path = new Set<string>();
    let current: OrgStructureNode | undefined = node;
    while (current && !resolved.has(current.id)) {
      if (path.has(current.id)) { errors.push('The reporting tree contains a cycle. Correct the source file before publishing.'); break; }
      path.add(current.id);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    path.forEach(id => resolved.add(id));
  }
  const roots = nodes.filter(node => !node.parentId);
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const bucket = children.get(node.parentId) || [];
    bucket.push(node.id);
    children.set(node.parentId, bucket);
  }
  const queue = roots.map(node => ({ id: node.id, depth: 1 }));
  const visited = new Set<string>();
  for (let index = 0; index < queue.length; index++) {
    const entry = queue[index];
    if (visited.has(entry.id)) continue;
    visited.add(entry.id);
    if (entry.depth > ORG_STRUCTURE_MAX_DEPTH) {
      errors.push(`Reporting trees support up to ${ORG_STRUCTURE_MAX_DEPTH} levels.`);
      break;
    }
    for (const childId of children.get(entry.id) || []) queue.push({ id: childId, depth: entry.depth + 1 });
  }
  if (roots.length === 0 && nodes.length) errors.push('The hierarchy needs at least one root entry.');
  if (roots.length > 1) warnings.push(`${roots.length} separate reporting trees are included.`);
  const truncatedCount = nodes.filter(node => /\.\.\.$|…$/.test(node.name)).length;
  if (truncatedCount) warnings.push(`${truncatedCount} labels are truncated; position status and identity may be incomplete.`);
  if (!mapping.employeeId || !mapping.email) warnings.push('Stable employee IDs or work emails are missing. Review identity matches for every new export.');
  warnings.push('Chart vacancies are not verified Greenhouse openings. Reporting structure does not grant access.');
  return { nodes, errors: [...new Set(errors)].slice(0, 30), warnings, rootIds: roots.map(node => node.id) };
}

export function orgScopeNodeIds(nodes: OrgStructureNode[], rootId: string, depth: OrgScopeDepth): Set<string> {
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const bucket = children.get(node.parentId) || [];
    bucket.push(node.id);
    children.set(node.parentId, bucket);
  }
  const included = new Set<string>();
  if (!nodes.some(node => node.id === rootId)) return included;
  included.add(rootId);
  if (depth === 'own') return included;
  const queue = [...(children.get(rootId) || [])];
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index];
    if (included.has(id)) continue;
    included.add(id);
    if (depth === 'all') queue.push(...(children.get(id) || []));
  }
  return included;
}

export function validateOrgPayload(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['Unsupported organization structure.'];
  const payload = value as OrgStructurePayload;
  if (![1, 2].includes(payload.schemaVersion) || !Array.isArray(payload.nodes) || !payload.matches || typeof payload.matches !== 'object' || Array.isArray(payload.matches)) return ['Unsupported organization structure.'];
  if (Object.keys(payload).some(key => !['schemaVersion', 'asOf', 'sourceName', 'nodes', 'matches'].includes(key))) return ['The structure contains unsupported fields.'];
  const nodeKeys = ['id', 'parentId', 'name', 'title', 'location', 'employeeId', 'email', 'kind'];
  if (payload.nodes.some(node => !node || typeof node !== 'object' || Array.isArray(node)
    || Object.keys(node).some(key => !nodeKeys.includes(key))
    || typeof node.id !== 'string' || !node.id.trim() || typeof node.name !== 'string' || !node.name.trim()
    || ['parentId', 'title', 'location', 'employeeId', 'email'].some(key => {
      const field = node[key as keyof typeof node];
      return field !== null && field !== undefined && typeof field !== 'string';
    }))) return ['An entry contains invalid or unsupported fields.'];
  const mapping = Object.fromEntries(Object.keys(ORG_COLUMN_LABELS).map(key => [key, key])) as OrgColumnMapping;
  const review = reviewOrgRows(payload.nodes as unknown as Record<string, unknown>[], mapping);
  const errors = [...review.errors];
  if (typeof payload.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(payload.asOf) || Number.isNaN(Date.parse(payload.asOf)) || new Date(payload.asOf).toISOString().slice(0, 10) !== payload.asOf) errors.push('Choose a valid export as-of date.');
  if (typeof payload.sourceName !== 'string' || !payload.sourceName.trim() || payload.sourceName.length > 200) errors.push('Provide a source name of up to 200 characters.');
  const people = new Set(payload.nodes.filter(node => node.kind === 'person').map(node => node.id));
  const targets = new Set<string>();
  for (const [nodeId, match] of Object.entries(payload.matches)) {
    const identities = orgMatchIds(match);
    if (!people.has(nodeId) || !identities.length || (payload.schemaVersion === 1 ? typeof match !== 'string' : !Array.isArray(match))) errors.push('Each matched person must have valid Greenhouse account IDs.');
    for (const userId of identities) {
      if (typeof userId !== 'string' || !userId || userId.length > 300 || targets.has(userId)) errors.push('A Greenhouse account can belong to only one chart person.');
      targets.add(userId);
    }
  }
  if (payload.nodes.some(node => !['person', 'vacancy', 'unknown'].includes(node.kind))) errors.push('An entry has an unsupported node type.');
  return [...new Set(errors)];
}
