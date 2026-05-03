/**
 * Client-side AES-256-GCM encryption with placeholder mapping.
 *
 * Pipeline:
 *   1. Detect sensitive substrings in user input (email, phone, IDs, cards, IPs, …)
 *   2. Encrypt each match individually with AES-256-GCM (random 96-bit IV)
 *   3. Replace it with an opaque placeholder tag like [ENC_001]
 *   4. Sign the (iv || ciphertext) blob with HMAC-SHA256 for tamper detection
 *   5. Send only placeholders to the server / LLM — raw values never leave
 *      the user's browser
 *   6. On response, restore placeholders via an in-memory lookup map
 *
 * Keys live only in memory and rotate every N requests / 30 minutes.
 */

export type SensitiveKind =
  | "email"
  | "phone"
  | "national_id"
  | "card"
  | "apikey"
  | "ip"
  | "dob"
  | "iban";

export interface SensitiveMatch {
  kind: SensitiveKind;
  start: number;
  end: number;
  value: string;
}

function luhn(s: string): boolean {
  const digits = s.replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = parseInt(digits[i]!, 10);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function validIPv4(s: string): boolean {
  const parts = s.split(".");
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    const n = Number(p);
    return Number.isInteger(n) && n >= 0 && n <= 255 && p === String(n);
  });
}

// Patterns ordered most-specific-first; later patterns skip overlapping ranges.
const PATTERNS: Array<{
  kind: SensitiveKind;
  rx: RegExp;
  validate?: (s: string) => boolean;
}> = [
  { kind: "email", rx: /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi },
  { kind: "apikey", rx: /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { kind: "apikey", rx: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: "apikey", rx: /\bghp_[A-Za-z0-9]{30,}\b/g },
  { kind: "apikey", rx: /\bBearer\s+[A-Za-z0-9._\-]{20,}\b/gi },
  { kind: "iban", rx: /\b[A-Z]{2}\d{2}[A-Z0-9]{8,30}\b/g },
  { kind: "card", rx: /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, validate: luhn },
  { kind: "phone", rx: /\b(?:\+?966|0)?5\d{8}\b/g },
  {
    kind: "phone",
    rx: /\+?\d{1,3}[-. ]?\(?\d{2,4}\)?[-. ]?\d{3,4}[-. ]?\d{3,4}/g,
  },
  { kind: "ip", rx: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, validate: validIPv4 },
  { kind: "dob", rx: /\b(?:19|20)\d{2}[-/]\d{2}[-/]\d{2}\b/g },
  { kind: "national_id", rx: /\b\d{10}\b/g }, // last — broad fallback
];

/**
 * Find every sensitive substring in `text`. Overlapping matches are resolved
 * first-match-wins (since most-specific patterns come first).
 */
export function detectSensitive(text: string): SensitiveMatch[] {
  const matches: SensitiveMatch[] = [];
  const claimed = new Uint8Array(text.length);
  for (const { kind, rx, validate } of PATTERNS) {
    rx.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
      if (validate && !validate(m[0])) continue;
      let overlap = false;
      for (let i = m.index; i < m.index + m[0].length; i++) {
        if (claimed[i]) {
          overlap = true;
          break;
        }
      }
      if (overlap) continue;
      for (let i = m.index; i < m.index + m[0].length; i++) claimed[i] = 1;
      matches.push({ kind, start: m.index, end: m.index + m[0].length, value: m[0] });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

// ─────────────────────────────────────────────────────────────────────────────
// Session keys
// ─────────────────────────────────────────────────────────────────────────────

export interface SessionKey {
  aesKey: CryptoKey;
  hmacKey: CryptoKey;
  createdAt: number;
  requestCount: number;
  /** Opaque short id for security logs — NEVER the actual key bytes. */
  id: string;
}

export const SESSION_TTL_MS = 30 * 60 * 1000;
export const KEY_ROTATION_THRESHOLD = 50;

function shortId(): string {
  const buf = new Uint8Array(6);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function generateSessionKey(): Promise<SessionKey> {
  const aesKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false, // non-extractable — we never expose raw key material
    ["encrypt", "decrypt"],
  );
  const hmacKey = await crypto.subtle.generateKey(
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  return { aesKey, hmacKey, createdAt: Date.now(), requestCount: 0, id: shortId() };
}

export function isExpired(key: SessionKey, now: number = Date.now()): boolean {
  return now - key.createdAt > SESSION_TTL_MS;
}
export function shouldRotate(key: SessionKey): boolean {
  return key.requestCount >= KEY_ROTATION_THRESHOLD;
}

// ─────────────────────────────────────────────────────────────────────────────
// Encrypt / Decrypt
// ─────────────────────────────────────────────────────────────────────────────

export interface EncryptedField {
  tag: string;        // [ENC_001]
  kind: SensitiveKind;
  ciphertext: string; // base64(iv || ct||authTag)
  hmac: string;       // base64
}

export interface EncryptionResult {
  /** Text with sensitive substrings replaced by [ENC_NNN] placeholders. */
  text: string;
  /** Encrypted blobs (audit trail / future server-side decrypt support). */
  fields: EncryptedField[];
  /** placeholder → original. Held in memory only — never serialized. */
  map: Map<string, string>;
}

const TAG_RX = /\[ENC_(\d{3,})\]/g;

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64encode(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]!);
  return btoa(s);
}
function b64decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function encryptOne(plain: string, key: SessionKey) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ctBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key.aesKey,
    enc.encode(plain) as BufferSource,
  );
  const combined = new Uint8Array(iv.length + ctBuf.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ctBuf), iv.length);
  const hmacBuf = await crypto.subtle.sign("HMAC", key.hmacKey, combined as BufferSource);
  return { ct: b64encode(combined), hmac: b64encode(hmacBuf) };
}

/**
 * Verify HMAC and decrypt — used when restoring server-roundtripped fields
 * (only relevant if/when fields are sent back from the server).
 */
export async function decryptOne(field: EncryptedField, key: SessionKey): Promise<string> {
  const combined = b64decode(field.ciphertext);
  const ok = await crypto.subtle.verify(
    "HMAC",
    key.hmacKey,
    b64decode(field.hmac) as BufferSource,
    combined as BufferSource,
  );
  if (!ok) throw new Error("HMAC verification failed — ciphertext tampered");
  const iv = combined.slice(0, 12);
  const body = combined.slice(12);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key.aesKey,
    body as BufferSource,
  );
  return dec.decode(plainBuf);
}

/**
 * Encrypt every sensitive substring in `text` and replace it with a
 * placeholder tag. The tag is opaque to the LLM and the network; only the
 * caller's in-memory `map` can resolve it back to plaintext.
 */
export async function encryptSensitive(text: string, key: SessionKey): Promise<EncryptionResult> {
  const matches = detectSensitive(text);
  if (matches.length === 0) {
    return { text, fields: [], map: new Map() };
  }
  const map = new Map<string, string>();
  const fields: EncryptedField[] = [];
  let out = "";
  let cursor = 0;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i]!;
    const tag = `[ENC_${String(i + 1).padStart(3, "0")}]`;
    const { ct, hmac } = await encryptOne(m.value, key);
    out += text.slice(cursor, m.start) + tag;
    cursor = m.end;
    map.set(tag, m.value);
    fields.push({ tag, kind: m.kind, ciphertext: ct, hmac });
  }
  out += text.slice(cursor);
  key.requestCount++;
  // Security log — counts only, never values
  // eslint-disable-next-line no-console
  console.info(
    `[encryption] sid=${key.id} fields_encrypted=${fields.length} kinds=${fields
      .map((f) => f.kind)
      .join(",")} alg=AES-256-GCM`,
  );
  return { text: out, fields, map };
}

/**
 * Restore placeholder tags the model echoed back to their original plaintext
 * by looking them up in the per-request map.
 *
 * The model never saw real ciphertext (only opaque tags), so this is a pure
 * lookup. HMAC verification is only required when consuming an
 * `EncryptedField` from an untrusted source (see `decryptOne`).
 */
export function restorePlaceholders(text: string, map: Map<string, string>): string {
  if (map.size === 0) return text;
  return text.replace(TAG_RX, (full) => map.get(full) ?? full);
}

/** Count of placeholder tags appearing in a string. */
export function countPlaceholders(text: string): number {
  const m = text.match(TAG_RX);
  return m ? m.length : 0;
}
