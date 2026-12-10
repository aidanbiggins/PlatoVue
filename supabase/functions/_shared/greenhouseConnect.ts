// What greenhouse-validate-key writes after a Harvest v3 credential passes its
// test. Pure: no Deno-only imports, so Jest runs it
// (src/lib/__tests__/greenhouseConnect.test.ts).
//
// An org with an integration row gets ONLY the four v3 columns updated.
// updated_at must not move: the backfill reads a newer
// gh_integrations.updated_at as a settings change and re-pulls every job.
// sync_enabled stays as it is.
//
// An org with no row connects with the v3 credential alone (migration 103
// lets encrypted_api_key, the retired Harvest v1 key, be null): the row is
// created with the scheduled sync on, so the 10-minute cron starts its first pull.

/** The AES-GCM vault blob encryptForVault returns. */
export interface VaultBlob {
  ciphertext: string;
  iv: string;
  version: number;
}

export interface V3ConnectInput {
  /** Whether the org already has a gh_integrations row. */
  exists: boolean;
  organizationId: string;
  userId: string;
  clientId: string;
  encryptedSecret: VaultBlob;
  subUserId: string | null;
  validatedAt: string;
}

export interface V3CredentialPatch {
  v3_client_id: string;
  encrypted_v3_client_secret: VaultBlob;
  v3_sub_user_id: string | null;
  v3_validated_at: string;
}

export interface V3ConnectRow extends V3CredentialPatch {
  organization_id: string;
  encrypted_api_key: null;
  sync_enabled: true;
  validation_error: null;
  created_by: string;
  updated_by: string;
}

export type V3ConnectWrite =
  | { kind: 'update'; patch: V3CredentialPatch }
  | { kind: 'insert'; row: V3ConnectRow; patchOnConflict: V3CredentialPatch };

export function v3ConnectWrite(input: V3ConnectInput): V3ConnectWrite {
  const patch: V3CredentialPatch = {
    v3_client_id: input.clientId,
    encrypted_v3_client_secret: input.encryptedSecret,
    v3_sub_user_id: input.subUserId,
    v3_validated_at: input.validatedAt,
  };
  if (input.exists) return { kind: 'update', patch };
  return {
    kind: 'insert',
    row: {
      organization_id: input.organizationId,
      encrypted_api_key: null,
      ...patch,
      sync_enabled: true,
      validation_error: null,
      created_by: input.userId,
      updated_by: input.userId,
    },
    // Another admin connected the same org a moment earlier (23505): store
    // this credential on their row exactly as for an existing connection.
    patchOnConflict: patch,
  };
}

/**
 * Why a NEW connection is refused when the org already holds rows: Greenhouse
 * records would sit beside sample or CSV rows and every number would count
 * both. Same rule as the import path ("Switching between demo and real data
 * requires ... an explicit Clear data action first").
 */
export const ORG_HAS_DATA_MESSAGE =
  'This workspace already holds imported or sample data. Greenhouse records would mix with it and every number would be wrong. Clear it first in Settings → Organization and access → Danger zone → Clear data, then connect.';

/**
 * The function is deployed but migration 103 is not applied yet, so a v3-only
 * row cannot be stored (23502 on encrypted_api_key). Release order is 103,
 * then this function, then the app (scripts/self-serve-release-check.js); this
 * says so instead of "persist failed" if that order slips.
 */
export const V3_ONLY_NOT_READY_MESSAGE =
  'Connecting Greenhouse with a Harvest v3 credential alone is not switched on yet. Import a CSV or Excel export for now, or try again later.';

/** What a Greenhouse function answers for a deleted organization (migration 108). */
export const ORGANIZATION_DELETED_MESSAGE =
  'This organization was deleted, so Greenhouse no longer connects or syncs for it.';

/**
 * Whether greenhouse-validate-key, -backfill or -discover may act for an
 * organization. `row` is its organizations row (null when there is none). A
 * deleted organization keeps its admins' memberships, so the membership check
 * alone would let them connect it and keep it syncing on the shared database;
 * the scheduler skips it too (108).
 */
export function organizationRefusal(
  row: { deleted_at: string | null } | null,
): { status: 404 | 410; reason: 'organization_not_found' | 'organization_deleted'; message: string } | null {
  if (!row) return { status: 404, reason: 'organization_not_found', message: 'organization not found' };
  if (row.deleted_at) return { status: 410, reason: 'organization_deleted', message: ORGANIZATION_DELETED_MESSAGE };
  return null;
}
