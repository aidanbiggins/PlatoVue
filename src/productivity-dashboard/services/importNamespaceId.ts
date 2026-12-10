// A CSV import's ids, readable without the parser (selectors, the UI, the
// addresses): their namespace, and which id cells are usable ids at all.

/**
 * The organization prefix a CSV import puts on its ids (`<org uuid>:<id>`).
 * The ATS's own ids repeat across companies while the tables' keys are
 * global, so a new CSV import namespaces them (owner 2026-10-25).
 */
const IMPORT_NAMESPACE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:/i;

/** An id without its import namespace: the ATS's own id. */
export function stripImportNamespace(id: string): string {
  return id.replace(IMPORT_NAMESPACE, '');
}

/** The namespace an id carries (`<org uuid>:`), or '' when it has none. */
export function importNamespaceOf(id: string): string {
  return IMPORT_NAMESPACE.exec(id)?.[0] ?? '';
}

/**
 * A usable id cell: not blank, not a name (has spaces) and not an email. The
 * import treats any other cell as absent (candidate names design D9), and an
 * address never carries one (routes/entityPaths candidatePath).
 */
export function usableIdCell(raw: string | undefined | null): string | null {
  const id = (raw ?? '').trim();
  if (!id) return null;
  if (/\s/.test(id) || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(id)) return null;
  return id;
}
