// AI Vault Crypto Edge Function
// Server-side encryption/decryption of AI API keys using AES-GCM
// Master key stored in Supabase secrets - NEVER exposed to client

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

// ===== TYPES =====

interface EncryptRequest {
  action: 'encrypt';
  plaintext: string;
}

interface DecryptRequest {
  action: 'decrypt';
  encrypted_blob: EncryptedBlob;
}

interface EncryptedBlob {
  ciphertext: string; // base64
  iv: string; // base64
  version: number; // For key rotation support
}

type VaultRequest = EncryptRequest | DecryptRequest;

// ===== CRYPTO UTILITIES =====

const IV_LENGTH = 12; // 96 bits for AES-GCM
const CURRENT_VERSION = 1;

/**
 * Convert ArrayBuffer to base64 string
 */
function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Convert base64 string to Uint8Array
 */
function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Get the master encryption key from environment
 * Key should be a 256-bit (32-byte) key encoded as base64
 */
async function getMasterKey(): Promise<CryptoKey> {
  const masterKeyBase64 = Deno.env.get('AI_VAULT_MASTER_KEY');

  if (!masterKeyBase64) {
    throw new Error('AI_VAULT_MASTER_KEY not configured');
  }

  const keyBytes = base64ToUint8Array(masterKeyBase64);

  if (keyBytes.length !== 32) {
    throw new Error('AI_VAULT_MASTER_KEY must be 32 bytes (256 bits)');
  }

  return crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt plaintext using AES-GCM
 */
async function encrypt(plaintext: string): Promise<EncryptedBlob> {
  const key = await getMasterKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const encoder = new TextEncoder();

  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext)
  );

  return {
    ciphertext: arrayBufferToBase64(ciphertext),
    iv: arrayBufferToBase64(iv.buffer),
    version: CURRENT_VERSION,
  };
}

/**
 * Decrypt ciphertext using AES-GCM
 */
async function decrypt(blob: EncryptedBlob): Promise<string> {
  const key = await getMasterKey();
  const iv = base64ToUint8Array(blob.iv);
  const ciphertext = base64ToUint8Array(blob.ciphertext);

  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  );

  const decoder = new TextDecoder();
  return decoder.decode(decrypted);
}

/**
 * Verify the request is from an authenticated user
 */
async function verifyAuth(req: Request): Promise<string | null> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader) {
    console.log('[Auth] No authorization header');
    return null;
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');

  if (!supabaseUrl || !supabaseAnonKey) {
    console.error('[Auth] Supabase configuration missing');
    return null;
  }

  // Create client with the user's auth header
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: { Authorization: authHeader },
    },
  });

  const { data: { user }, error } = await supabase.auth.getUser();

  if (error) {
    console.error('[Auth] Error verifying user:', error.message);
    return null;
  }

  if (!user) {
    console.log('[Auth] No user found');
    return null;
  }

  // A connected app (OAuth token) never decrypts AI keys.
  if (isDelegatedToken(authHeader)) {
    console.log('[Auth] Connected-app token refused');
    return null;
  }

  console.log('[Auth] User verified:', user.id);
  return user.id;
}

// ===== MAIN HANDLER =====

serve(async (req: Request) => {
  // Per-request CORS
  const cors = buildCorsHeaders(req, {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  });

  if (!cors.allowed) {
    return new Response(
      JSON.stringify({ error: 'Origin not allowed' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors.headers });
  }

  try {
    // SECURITY: Require authenticated user for all operations
    // This prevents unauthenticated callers from encrypting or decrypting data.
    const userId = await verifyAuth(req);
    if (!userId) {
      return new Response(
        JSON.stringify({ error: { code: 'unauthorized', message: 'Valid user JWT required' } }),
        { status: 401, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    console.log('[VaultCrypto] Authenticated request from user:', userId);

    // Parse request
    const request: VaultRequest = await req.json();

    if (request.action === 'encrypt') {
      if (!request.plaintext) {
        return new Response(
          JSON.stringify({ error: { code: 'missing_field', message: 'plaintext is required' } }),
          { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
      }

      const blob = await encrypt(request.plaintext);

      return new Response(
        JSON.stringify({ encrypted_blob: blob }),
        { status: 200, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    if (request.action === 'decrypt') {
      if (!request.encrypted_blob) {
        return new Response(
          JSON.stringify({ error: { code: 'missing_field', message: 'encrypted_blob is required' } }),
          { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
      }

      // The blob must be an org AI key of an org the caller belongs to.
      // Without this binding any member could decrypt any stored secret
      // (including another org's Greenhouse token) by pasting its ciphertext.
      const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      // Allowed blobs: the caller's own user_ai_vault rows, and org_ai_keys
      // rows of orgs the caller belongs to. Compared by ciphertext in code
      // (jsonb equality through PostgREST is not reliable for this shape).
      const wanted = (request.encrypted_blob as { ciphertext?: string }).ciphertext ?? '';
      const matches = (rows: Array<{ encrypted_key?: { ciphertext?: string } | null }> | null) =>
        !!wanted && (rows ?? []).some((r) => r.encrypted_key?.ciphertext === wanted);
      const { data: memberships } = await admin.from('organization_members').select('organization_id').eq('user_id', userId);
      const orgIds = (memberships ?? []).map((m: { organization_id: string }) => m.organization_id);
      const { data: ownVault } = await admin.from('user_ai_vault').select('encrypted_key').eq('user_id', userId);
      const { data: orgKeys } = orgIds.length
        ? await admin.from('org_ai_keys').select('encrypted_key').in('organization_id', orgIds)
        : { data: [] as Array<{ encrypted_key: { ciphertext?: string } | null }> };
      if (!matches(ownVault as never) && !matches(orgKeys as never)) {
        return new Response(
          JSON.stringify({ error: { code: 'forbidden', message: 'This key is not available to your organization' } }),
          { status: 403, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
      }

      try {
        const plaintext = await decrypt(request.encrypted_blob);

        return new Response(
          JSON.stringify({ plaintext }),
          { status: 200, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
      } catch {
        return new Response(
          JSON.stringify({ error: { code: 'decryption_failed', message: 'Failed to decrypt' } }),
          { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
      }
    }

    return new Response(
      JSON.stringify({ error: { code: 'invalid_action', message: 'action must be "encrypt" or "decrypt"' } }),
      { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Vault Crypto Error:', (error as Error).message);

    return new Response(
      JSON.stringify({
        error: {
          code: 'internal_error',
          message: 'An error occurred processing your request',
        }
      }),
      { status: 500, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
    );
  }
});
