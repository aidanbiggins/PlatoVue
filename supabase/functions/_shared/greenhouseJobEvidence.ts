type SourceRecord = Record<string, unknown>;

function record(value: unknown): SourceRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as SourceRecord : {};
}

function identifier(value: unknown): string | number | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : null;
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) ? value : null;
}

function sourceText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function greenhouseJobEvidence(job: SourceRecord) {
  const managers = record(job.hiring_team).hiring_managers;
  const managerIds = Array.isArray(managers) && managers.every(manager => {
    const id = record(manager).id;
    return typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
  }) ? [...new Set(managers.map(manager => `gh-hm-${record(manager).id}`))] : null;
  const openings = Array.isArray(job.openings) ? job.openings.map(value => {
    const opening = record(value);
    const applicationId = identifier(opening.application_id);
    const invalidAssignment = opening.application_id != null && applicationId === null;
    return {
      id: identifier(opening.id),
      opening_id: sourceText(opening.opening_id),
      status: invalidAssignment ? null : sourceText(opening.status),
      opened_at: sourceText(opening.opened_at),
      closed_at: sourceText(opening.closed_at),
      close_reason: sourceText(record(opening.close_reason).name),
      application_id: applicationId,
    };
  }) : null;
  return {
    hiring_manager_ids: managerIds,
    openings_observed: openings !== null,
    opening_ids: openings?.map(opening => opening.opening_id) ?? null,
    openings,
  };
}

export function greenhouseJobEvidenceFingerprint(rawData: unknown): string {
  const raw = record(rawData);
  const normalizedDate = (value: unknown) => {
    if (typeof value !== 'string') return null;
    const timestamp = Date.parse(value);
    return Number.isFinite(timestamp) ? timestamp : value;
  };
  const normalizedId = (value: unknown) => value == null ? null : String(value);
  const openings = Array.isArray(raw.openings) ? raw.openings.map(value => {
    const opening = record(value);
    return JSON.stringify([
      normalizedId(opening.id), normalizedId(opening.opening_id), opening.status ?? null,
      normalizedDate(opening.opened_at), normalizedDate(opening.closed_at),
      opening.close_reason ?? null, normalizedId(opening.application_id),
    ]);
  }).sort() : null;
  return JSON.stringify({
    observed: raw.openings_observed ?? null,
    managers: Array.isArray(raw.hiring_manager_ids) ? [...new Set(raw.hiring_manager_ids.map(normalizedId))].sort() : null,
    openings,
  });
}
