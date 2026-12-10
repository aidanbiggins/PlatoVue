// Candidate name encryption. Design: docs/candidate-names-design-2026-09-22.md (D5).
//
// AES-256-GCM with a per-row random 12-byte IV and additional authenticated
// data that binds the ciphertext to the organization and the person, so a
// row copied to another tenant or another person fails to decrypt. Keys come
// from CANDIDATE_NAMES_KEY_V<n> (base64, 32 bytes); CANDIDATE_NAMES_KEY_CURRENT
// names the version new rows use. Each version is imported once per isolate.
// An HMAC key is derived from each version with HKDF so unchanged names can
// be recognised without decrypting and without a second secret.
//
// Errors are fixed strings so callers can map them to status codes without
// ever forwarding text that could carry a name.

export type CandidateNamesErrorCode = 'key_unavailable' | 'integrity' | 'bad_input';

export class CandidateNamesError extends Error {
  code: CandidateNamesErrorCode;
  constructor(code: CandidateNamesErrorCode) {
    super(code);
    this.code = code;
    this.name = 'CandidateNamesError';
  }
}

export interface EncryptedName {
  ciphertext: string;   // base64
  iv: string;           // base64 of 12 bytes (16 characters)
  key_version: number;
  name_hmac: string;    // base64
}

export interface StoredName {
  ciphertext: string;
  iv: string;
  key_version: number;
}

const MAX_NAME_LENGTH = 200;
const MAX_VERSION_SCAN = 64;
const IV_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

interface KeySet {
  aes: Map<number, CryptoKey>;
  hmac: Map<number, CryptoKey>;
  current: number;
}

let keySet: KeySet | null = null;

function readEnv(name: string): string | undefined {
  try {
    return Deno.env.get(name) ?? undefined;
  } catch {
    return undefined;
  }
}

async function importVersion(version: number, b64: string, into: KeySet): Promise<void> {
  let raw: Uint8Array;
  try {
    raw = base64ToBytes(b64.trim());
  } catch {
    throw new CandidateNamesError('key_unavailable');
  }
  if (raw.length !== 32) throw new CandidateNamesError('key_unavailable');
  const aes = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const hkdf = await crypto.subtle.importKey('raw', raw, { name: 'HKDF' }, false, ['deriveKey']);
  const hmac = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode('candidate_name_hmac') },
    hkdf,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  into.aes.set(version, aes);
  into.hmac.set(version, hmac);
}

/**
 * Import every key version present in the environment (once per isolate)
 * and decide the current one. Throws key_unavailable when no key exists or
 * the current version has none.
 */
export async function loadKeys(force = false): Promise<{ current: number; versions: number[] }> {
  if (keySet && !force) return { current: keySet.current, versions: [...keySet.aes.keys()] };
  const next: KeySet = { aes: new Map(), hmac: new Map(), current: 0 };
  for (let v = 1; v <= MAX_VERSION_SCAN; v++) {
    const b64 = readEnv(`CANDIDATE_NAMES_KEY_V${v}`);
    if (b64) await importVersion(v, b64, next);
  }
  if (next.aes.size === 0) throw new CandidateNamesError('key_unavailable');
  const declared = Number.parseInt(readEnv('CANDIDATE_NAMES_KEY_CURRENT') ?? '', 10);
  next.current = Number.isInteger(declared) && declared > 0 ? declared : Math.max(...next.aes.keys());
  if (!next.aes.has(next.current)) throw new CandidateNamesError('key_unavailable');
  keySet = next;
  return { current: next.current, versions: [...next.aes.keys()] };
}

/** Test seam: forget imported keys so the next call re-reads the environment. */
export function resetKeysForTests(): void {
  keySet = null;
}

async function keysFor(version: number): Promise<{ aes: CryptoKey; hmac: CryptoKey }> {
  let set = keySet ?? (await loadKeys(), keySet!);
  if (!set.aes.has(version)) {
    // A version this isolate has not seen: re-read the environment once.
    await loadKeys(true);
    set = keySet!;
    if (!set.aes.has(version)) throw new CandidateNamesError('key_unavailable');
  }
  return { aes: set.aes.get(version)!, hmac: set.hmac.get(version)! };
}

export function isCanonicalUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

/** Trim and collapse whitespace; null when the value is not a usable name. */
export function normalizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name || name.length > MAX_NAME_LENGTH) return null;
  return name;
}

/**
 * A name reduced to its first and last initials, "J…S": what an initials-only
 * reader sees. A single-word name gives "J…". A "Last, First" name is read the
 * right way round, and a trailing Jr., Sr., II, III or IV is not an initial.
 * Initials are whole characters, so "Øyvind" gives "Ø" and "Ælfred" "Æ".
 */
export function initialsOf(name: string): string {
  const cleaned = name.replace(/\s+/g, ' ').trim();
  const parts = cleaned.split(',').map((part) => part.trim()).filter(Boolean);
  const tokens = (parts.length >= 2 ? [...parts[1].split(' '), ...parts[0].split(' ')] : cleaned.split(' ')).filter(Boolean);
  const SUFFIX = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv']);
  while (tokens.length > 1 && SUFFIX.has(tokens[tokens.length - 1].toLowerCase())) tokens.pop();
  const first = (token: string) => (Array.from(token)[0] ?? '').toLocaleUpperCase();
  if (tokens.length === 0) return '';
  if (tokens.length === 1) return `${first(tokens[0])}\u2026`;
  return `${first(tokens[0])}\u2026${first(tokens[tokens.length - 1])}`;
}

export function aadFor(organizationId: string, personKey: string): Uint8Array {
  return encoder.encode(`candidate_name|${organizationId}|${personKey}`);
}

export async function nameHmac(version: number, organizationId: string, personKey: string, name: string): Promise<string> {
  const { hmac } = await keysFor(version);
  const sig = await crypto.subtle.sign('HMAC', hmac, encoder.encode(`${organizationId}|${personKey}|${name}`));
  return bytesToBase64(new Uint8Array(sig));
}

export async function encryptCandidateName(organizationId: string, personKey: string, name: string): Promise<EncryptedName> {
  if (!isCanonicalUuid(organizationId) || !personKey || normalizeName(name) !== name) {
    throw new CandidateNamesError('bad_input');
  }
  const { current } = await loadKeys();
  const { aes } = await keysFor(current);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: aadFor(organizationId, personKey) },
    aes,
    encoder.encode(name),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    iv: bytesToBase64(iv),
    key_version: current,
    name_hmac: await nameHmac(current, organizationId, personKey, name),
  };
}

export async function decryptCandidateName(organizationId: string, personKey: string, row: StoredName): Promise<string> {
  if (!isCanonicalUuid(organizationId) || !personKey) throw new CandidateNamesError('bad_input');
  const version = Number(row.key_version);
  if (!Number.isInteger(version) || version < 1) throw new CandidateNamesError('integrity');
  const { aes } = await keysFor(version);
  let iv: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    iv = base64ToBytes(row.iv);
    ciphertext = base64ToBytes(row.ciphertext);
  } catch {
    throw new CandidateNamesError('integrity');
  }
  if (iv.length !== IV_BYTES) throw new CandidateNamesError('integrity');
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aadFor(organizationId, personKey) },
      aes,
      ciphertext,
    );
    return decoder.decode(plain);
  } catch {
    throw new CandidateNamesError('integrity');
  }
}
