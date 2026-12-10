/**
 * The words the page finder hands to Help ("Search help for …"), kept in
 * memory and read once by the Help page. Never in the address: the finder
 * invites a name, and a typed name in the address would sit in the address
 * bar and the browser history. Help's own /help?q= links still work.
 */
let pending: string | null = null;

/** Leave the words for the Help page that opens next. */
export function handHelpQuery(query: string): void {
  pending = query.trim() || null;
}

/** The words left for Help, once: the next read finds none. */
export function takeHelpQuery(): string | null {
  const query = pending;
  pending = null;
  return query;
}
