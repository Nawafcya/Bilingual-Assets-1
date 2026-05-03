import { useCallback, useRef } from "react";
import {
  encryptSensitive,
  generateSessionKey,
  isExpired,
  restorePlaceholders,
  shouldRotate,
  type SessionKey,
} from "@/lib/encryption";

export interface EncryptedSend {
  /** Placeholdered text safe to transmit. */
  text: string;
  /** Number of substrings encrypted. */
  fieldsEncrypted: number;
  /** Per-kind counts (e.g. {email:1, phone:2}). */
  kindCounts: Record<string, number>;
  /** Opaque session key id (for UI display only — never the key bytes). */
  sessionKeyId: string;
  /**
   * Decrypt a server response by restoring placeholders to plaintext.
   * Idempotent — safe to call once.
   */
  decrypt: (responseText: string) => string;
}

/**
 * React hook that owns a single AES-256-GCM session key in memory and
 * orchestrates per-request encrypt → send → decrypt.
 *
 * Key lifecycle:
 *   - Created lazily on first encrypt
 *   - Rotated after 50 requests
 *   - Rotated after 30 minutes
 *   - Discarded on full page reload (memory-only, never persisted)
 */
export function useSessionEncryption() {
  const keyRef = useRef<SessionKey | null>(null);

  const ensureKey = useCallback(async (): Promise<SessionKey> => {
    const cur = keyRef.current;
    if (!cur || isExpired(cur) || shouldRotate(cur)) {
      const next = await generateSessionKey();
      // eslint-disable-next-line no-console
      console.info(
        `[encryption] session key ${cur ? "rotated" : "generated"} sid=${next.id} alg=AES-256-GCM`,
      );
      keyRef.current = next;
    }
    return keyRef.current!;
  }, []);

  const encrypt = useCallback(async (text: string): Promise<EncryptedSend> => {
    const key = await ensureKey();
    const result = await encryptSensitive(text, key);
    const kindCounts: Record<string, number> = {};
    for (const f of result.fields) {
      kindCounts[f.kind] = (kindCounts[f.kind] || 0) + 1;
    }
    const map = result.map;
    return {
      text: result.text,
      fieldsEncrypted: result.fields.length,
      kindCounts,
      sessionKeyId: key.id,
      decrypt: (responseText: string) => restorePlaceholders(responseText, map),
    };
  }, [ensureKey]);

  return { encrypt };
}
