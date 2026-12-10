/**
 * The second line under a req title in the Forecasting and On-track tables:
 * job family (else function) · level · region. A part the req does not carry
 * is left out; nothing is filled in. Null when there is nothing to say.
 */
export function reqSubtitle(req: {
  job_family?: string | null;
  function?: string | null;
  level?: string | null;
  location_region?: string | null;
}): string | null {
  const parts = [req.job_family || req.function, req.level, req.location_region]
    .map(part => (part == null ? '' : String(part).trim()))
    .filter(Boolean);
  return parts.length > 0 ? parts.join(' \u00b7 ') : null;
}
